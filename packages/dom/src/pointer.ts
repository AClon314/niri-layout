/**
 * Pointer/keyboard interaction and switchable drag backends.
 *
 * - Default drag backend is environment-dependent (`dnd/environment.ts`):
 *   Chromium-family mobile browsers use Pointer Events with `setPointerCapture`
 *   (Chromium issue 363930156); all other environments default to native HTML5
 *   Drag & Drop. Explicit `"pointer"`/`"native"` config always wins.
 * - Shared target/feedback/commit core lives in `dnd/core.ts`; the native
 *   backend handles HTML5 Drag & Drop for mouse drags (touch/pen keep the
 *   pointer backend); see `dnd/native.ts`.
 * - Mouse: 4px threshold separates click/activate from drag.
 * - Touch/Pen:
 *   - pane header / splitter: `touch-action: none`, same gestures as mouse;
 *   - strip chip: swipe horizontally scrolls the strip, long-press (~320ms)
 *     starts a Chrome-style tab drag; tap activates;
 *   - strip background / label-free track: drag or swipe scrolls horizontally.
 * - Pointer moves are batched into rAF; nothing is re-measured per event.
 * - No command is emitted before pointerup (resize previews are runtime-only).
 * - `pointercancel` / `lostpointercapture` / `Escape` restore the pre-gesture
 *   state without touching the document.
 * - Strip chips can be reordered within a pipe, dragged onto another pipe
 *   (strip or body) to join it, or dragged outside the layout to detach a pane
 *   into a new pipe beside its old group.
 */
import {
  activeLayer,
  clampNodeSize,
  findNodePosition,
  focusTargetInSubtree,
  isAncestor,
  isLayerInteractive,
  isLayerLive,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isRootPipe,
  layerOfNode,
  nodeSizeLimits,
  parentPipeOf,
  NIRI_MODIFIER,
  planElementsMove,
  planLayoutAction,
  resolveLayoutKey,
  validateCommand,
  type LayoutAction,
  type LayerId,
  type LayoutCommand,
  type LayoutModifier,
  type MoveTarget,
  type NodeBox,
  type NodeId,
  type CanvasCamera,
  DEFAULT_LONG_PRESS_DURATION,
  resolveDoubleClickInterval,
  resolveLongPressDuration,
  resolveInputPriority,
  resolveDragBackend,
  resolveLayerWindow,
  resolveLayerWorld,
  resolveMaxLengthPx,
  resolvePipeTraits,
  resolveResizeMode,
  type Layer,
  type LayoutDoc,
} from "@niri-layout/core";
import { createFrameScheduler, type FrameScheduler } from "./resize.ts";
import { createAutoScroller, type AutoScroller } from "./scroll.ts";
import { isInteractiveTarget, px, readVar } from "./dom.ts";
import {
  capturePointer,
  createDoubleClickTracker,
  isLongPressRelease,
  matchesShortcutCombo,
} from "./gestures.ts";
import {
  createDragPreviewScene,
  createPointerDragPreview,
  type PointerDragPreviewHandle,
} from "./drag-preview.ts";
import { stripScrollAxis } from "./single-bar-target.ts";
import { defaultLayoutI18n, translatorFor } from "./i18n.ts";
import { createDragCore, gesturesYieldToPane } from "./dnd/core.ts";
import { createNativeDragBackend, type NativeDragBackend } from "./dnd/native.ts";
import {
  selectDragBackendForEnvironment,
  type DragBackendEnvironmentSource,
} from "./dnd/environment.ts";
import type {
  DragBackendKind,
  DragFeedbackState,
  DragHitTest,
  DragSource,
  InteractionConfig,
  InteractionHost,
  Interactions,
} from "./dnd/types.ts";
import type { PresentationMode } from "./layout-handle.ts";

export type {
  DragBackendKind,
  DropTarget,
  InteractionConfig,
  InteractionHost,
  Interactions,
  NativeDragConfig,
  NativeDragOrigin,
} from "./dnd/types.ts";

/**
 * Keep explicit `"pointer"`/`"native"` values; `"auto"`, unknown, null and
 * omitted values fall back to the environment default (Chromium mobile →
 * pointer, else native).
 */
export function normalizeDragBackend(
  value: unknown,
  source?: DragBackendEnvironmentSource,
): DragBackendKind {
  if (value === "pointer" || value === "native") return value;
  return selectDragBackendForEnvironment(source);
}

/**
 * Resolve the effective backend for a document: explicit active-root-pipe
 * `dragBackend` (`"pointer"`/`"native"`) wins; when it resolves to `"auto"` use
 * an explicit host `interaction.dragBackend` if given, otherwise the environment
 * default.
 */
export function resolveEffectiveDragBackend(
  doc: LayoutDoc,
  configured?: DragBackendKind | "auto",
  source?: DragBackendEnvironmentSource,
  pipeId?: NodeId,
): DragBackendKind {
  const preference = resolveDragBackend(doc, pipeId);
  if (preference === "pointer" || preference === "native") return preference;
  return normalizeDragBackend(configured, source);
}

export const DEFAULT_MODIFIER_KEY: LayoutModifier = "Alt";

const WINDOW_MIN_WIDTH = 160;
const WINDOW_MIN_HEIGHT = 120;

function normalizeModifierKey(value: unknown): LayoutModifier | null {
  if (value === null) return null;
  if (value === "Alt" || value === "Control" || value === "Meta") return value;
  return DEFAULT_MODIFIER_KEY;
}

type DragMode = "mouse" | "pending" | "scroll" | "ignore" | "drag";

interface NodeDragState extends DragFeedbackState {
  pointerId: number;
  pointerType: string;
  grabEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  started: boolean;
  mode: DragMode;
  dragEnabled: boolean;
  scrollEl: HTMLElement | null;
  scrollAxis: "x" | "y";
  startScroll: number;
  startedAt: number;
  longPressTimer: number | null;
  /** Touch/pen pending mode entered drag because the long-press timer fired. */
  longPressDragStarted: boolean;
  /** Pointer actually moved after the gesture began (cancels long-press-to-settings). */
  movedAfterDragStart: boolean;
  preview: PointerDragPreviewHandle | null;
}

interface ResizeState {
  pointerId: number;
  pointerType: string;
  nodeId: NodeId;
  nextNodeId: NodeId | null;
  parentPipeId: NodeId;
  axis: "x" | "y";
  field: "size" | "crossSize";
  mode: "push" | "split";
  grabEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  startExtent: number;
  nextStartExtent: number;
  size: number;
  nextSize: number;
  moved: boolean;
  startedAt: number;
  scroller: HTMLElement | null;
  lastClientX: number;
  lastClientY: number;
}

interface CornerAxisTarget {
  nodeId: NodeId;
  axis: "x" | "y";
  field: "size" | "crossSize";
  startExtent: number;
  sign: 1 | -1;
  min: number;
  max: number;
  size: number;
}

interface CornerResizeState {
  pointerId: number;
  grabEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  lastClientY: number;
  targets: CornerAxisTarget[];
  moved: boolean;
}

interface StripSwipeState {
  pointerId: number;
  scroller: HTMLElement;
  startClientX: number;
  startClientY: number;
  axis: "x" | "y";
  startScroll: number;
  moved: boolean;
}

interface ModResizeState {
  pointerId: number;
  pointerType: string;
  grabEl: HTMLElement;
  nodeId: NodeId;
  parentId: NodeId;
  mainAxis: "x" | "y";
  crossAxis: "x" | "y";
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  lastClientY: number;
  startMain: number;
  startCross: number;
  mainMin: number;
  mainMax: number;
  crossMin: number;
  crossMax: number;
  main: number;
  cross: number;
  mainChanged: boolean;
  crossChanged: boolean;
  moved: boolean;
}

interface CanvasPanState {
  pointerId: number;
  grabEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  startCamera: CanvasCamera;
}

interface ElementsMoveState {
  pointerId: number;
  grabEl: HTMLElement;
  targets: MoveTarget[];
  startClientX: number;
  startClientY: number;
  lastDx: number;
  lastDy: number;
  moved: boolean;
}

interface WindowResizeState {
  pointerId: number;
  grabEl: HTMLElement;
  layerId: LayerId;
  layerEl: HTMLElement;
  trackEl: HTMLElement | null;
  direction: "e" | "s" | "se";
  startClientX: number;
  startClientY: number;
  startWidth: number;
  startHeight: number;
  width: number;
  height: number;
  moved: boolean;
  originalWidth: string;
  originalHeight: string;
  originalTrackWidth: string;
  originalTrackHeight: string;
}

interface WindowDragState {
  pointerId: number;
  grabEl: HTMLElement;
  layerId: LayerId;
  layerEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  startWorldX: number;
  startWorldY: number;
  x: number;
  y: number;
  lastDx: number;
  lastDy: number;
  moved: boolean;
  originalLeft: string;
  originalTop: string;
  linkedTargets: MoveTarget[] | null;
}

export function createInteractions(host: InteractionHost, config: InteractionConfig = {}): Interactions {
  const doc = host.root.ownerDocument;
  const t = translatorFor(config.i18n ?? defaultLayoutI18n);
  const win = doc.defaultView ?? window;
  const threshold = Math.max(0, config.dragThreshold ?? 4);
  const dragSource = config.dragSource ?? "header";
  let dragPreview = config.dragPreview ?? "label";
  const keyboardEnabled = config.keyboard ?? true;
  const dragEnabled = config.drag ?? true;
  const resizeEnabled = config.resize ?? true;
  const autoScrollConfig = config.autoScroll === false ? null : (config.autoScroll ?? {});
  const longPressMsFor = (
    kind: "chip" | "splitter",
    pipeId?: NodeId,
  ): number => {
    const docNow = host.getDoc();
    const resolved = resolveLongPressDuration(docNow, pipeId);
    if (resolved !== DEFAULT_LONG_PRESS_DURATION) {
      return Math.max(1, resolved);
    }
    const override = kind === "chip" ? config.chipLongPressMs : config.splitterLongPressMs;
    if (override !== undefined && Number.isFinite(override) && override > 0) {
      return Math.max(1, override);
    }
    return Math.max(1, resolved);
  };
  const middleClickClose = config.middleClickClose ?? true;
  const threeFingerScroll = config.threeFingerScroll ?? true;
  const scheduler: FrameScheduler = createFrameScheduler();
  const scrollers = new Map<HTMLElement, AutoScroller>();
  const CHIPS = ".nl-pipe-strip-tab";

  let drag: NodeDragState | null = null;
  let dragBackend: DragBackendKind = normalizeDragBackend(config.dragBackend);
  let nativeBackend: NativeDragBackend | null = null;
  let lastPointerType = "mouse";
  host.root.dataset.dragBackend = dragBackend;
  let resize: ResizeState | null = null;
  let cornerResize: CornerResizeState | null = null;
  let stripSwipe: StripSwipeState | null = null;
  let inputExclusive = false;
  let presentation: PresentationMode = "layout";
  let suppressClick = false;
  let suppressTimer: number | null = null;
  let doubleClickPipeId: NodeId | undefined;
  const layoutDoubleClick = createDoubleClickTracker({
    interval: () => resolveDoubleClickInterval(host.getDoc(), doubleClickPipeId),
  });

  function pipeScopeForTarget(target: EventTarget | null): NodeId | undefined {
    if (!(target instanceof Element)) return undefined;
    const nodeEl = target.closest<HTMLElement>(
      ".nl-pane[data-node-id], .nl-pipe[data-node-id]",
    );
    const id = nodeEl?.dataset.nodeId;
    if (!id) return undefined;
    const docNow = host.getDoc();
    const node = docNow.nodes[id];
    if (!node) return undefined;
    if (node.kind === "pipe") return id;
    return parentPipeOf(docNow, id)?.id;
  }

  function effectiveDragBackendForPipe(
    docNow: LayoutDoc,
    pipeId?: NodeId,
  ): DragBackendKind {
    const preference = pipeId ? resolveDragBackend(docNow, pipeId) : "auto";
    if (preference === "pointer" || preference === "native") return preference;
    return dragBackend;
  }
  let lastAnnouncement = "";
  let frameQueued = false;
  let hoveredEdge: HTMLElement | null = null;
  let edgeHighlightTargets: HTMLElement[] = [];
  let threeFinger: {
    lastX: number;
    lastY: number;
    scroller: HTMLElement;
    axis: "x" | "y";
  } | null = null;

  let modifierKey: LayoutModifier | null = normalizeModifierKey(
    config.modifierKey === undefined ? DEFAULT_MODIFIER_KEY : config.modifierKey,
  );
  let modifierHeld = false;
  let modActive = false;
  let modSuspended = false;
  let modTargetId: NodeId | null = null;
  let modPath: NodeId[] = [];
  let modShield: HTMLElement | null = null;
  let modShieldLayerId: LayerId | null = null;
  let modHighlightEl: HTMLElement | null = null;
  let modLastX = 0;
  let modLastY = 0;
  let modHasPointer = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastPointerSeen = false;
  let modResize: ModResizeState | null = null;
  let canvasPan: CanvasPanState | null = null;
  let elementsMove: ElementsMoveState | null = null;
  let windowResize: WindowResizeState | null = null;
  let windowDrag: WindowDragState | null = null;
  let suppressModContextMenu = false;
  let modContextMenuTimer: number | null = null;

  // --- gesture frame loop -------------------------------------------------

  function scheduleFrame(): void {
    if (frameQueued) return;
    frameQueued = true;
    scheduler.schedule(() => {
      frameQueued = false;
      if (drag?.started) updateDrag();
      else if (resize) updateResize();
      else if (cornerResize) updateCornerResize();
    });
  }

  function autoScrollInto(chain: Iterable<HTMLElement | null>): void {
    if (!autoScrollConfig) return;
    for (const element of chain) {
      if (!element) continue;
      let scroller = scrollers.get(element);
      if (!scroller) {
        scroller = createAutoScroller(element, autoScrollConfig);
        scrollers.set(element, scroller);
      }
      scroller.update(
        drag?.lastClientX ?? resize?.lastClientX ?? 0,
        drag?.lastClientY ?? resize?.lastClientY ?? 0,
      );
    }
  }

  function stopAutoScroll(): void {
    for (const scroller of scrollers.values()) scroller.stop();
  }

  function announce(message: string): void {
    if (message === lastAnnouncement) return;
    lastAnnouncement = message;
    host.announce(message);
  }

  function suppressNextClick(): void {
    suppressClick = true;
    if (suppressTimer !== null) win.clearTimeout(suppressTimer);
    suppressTimer = win.setTimeout(() => {
      suppressClick = false;
      suppressTimer = null;
    }, 0);
  }

  const dragCore = createDragCore({
    host,
    t,
    autoScroll: autoScrollConfig,
    ...(config.onDragOut !== undefined ? { onDragOut: config.onDragOut } : {}),
    announce,
    onDetachChange: (detach, popout) => {
      drag?.preview?.setDetach(detach, popout);
    },
  });

  // --- modifier gesture layer (selection/depth/drag/relative resize) ------

  function modifierPressed(event: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): boolean {
    if (!modifierKey) return false;
    if (modifierKey === "Alt") return event.altKey === true;
    if (modifierKey === "Control") return event.ctrlKey === true;
    return event.metaKey === true;
  }

  function isModifierKeyEvent(event: KeyboardEvent): boolean {
    if (!modifierKey) return false;
    return event.key === modifierKey;
  }

  function isModifierBlockedTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    if (target.closest(".nl-mod-shield")) return false;
    if (
      target.closest(
        ".layers-panel, .nl-pipe-settings, .nl-settings-panel, input, textarea, select, [contenteditable='true'], .cm-content",
      )
    ) {
      return true;
    }
    return isInteractiveTarget(target);
  }

  function canModifierActivate(target?: EventTarget | null): boolean {
    if (!modifierKey) return false;
    if (presentation === "document" || inputExclusive) return false;
    const docNow = host.getDoc();
    if (
      resolveInputPriority(docNow, pipeScopeForTarget(target ?? null)).gestures[0] !== "layout"
    ) {
      return false;
    }
    if (target !== undefined && target !== null && isModifierBlockedTarget(target)) return false;
    const active = activeLayer(docNow);
    if (!active || !isLayerLive(active) || !isLayerInteractive(active)) return false;
    return true;
  }

  function clearModHighlight(): void {
    if (modHighlightEl) {
      modHighlightEl.classList.remove("is-mod-target");
      modHighlightEl = null;
    }
  }

  function setModTarget(id: NodeId | null): void {
    const previous = modHighlightEl;
    const nextEl = id ? host.getNodeElement(id) : null;
    if (previous && previous !== nextEl) {
      previous.classList.remove("is-mod-target");
    }
    if (nextEl) {
      nextEl.classList.add("is-mod-target");
      modHighlightEl = nextEl;
    } else {
      modHighlightEl = null;
    }
    modTargetId = id;
  }

  function ensureModShield(): void {
    const docNow = host.getDoc();
    const active = activeLayer(docNow);
    if (!active || !isLayerLive(active) || !isLayerInteractive(active)) {
      modShield?.remove();
      modShield = null;
      modShieldLayerId = null;
      return;
    }
    if (
      modShield?.isConnected &&
      modShieldLayerId === active.id &&
      modShield.parentElement?.dataset.layerId === active.id
    ) {
      modShield.style.pointerEvents = modSuspended ? "none" : "";
      return;
    }
    modShield?.remove();
    const rootEl = host.getNodeElement(active.rootId);
    let layerEl = rootEl?.closest<HTMLElement>(".nl-layer") ?? null;
    if (!layerEl) {
      for (const candidate of host.root.querySelectorAll<HTMLElement>(".nl-layer")) {
        if (candidate.dataset.layerId === active.id) {
          layerEl = candidate;
          break;
        }
      }
    }
    if (!layerEl) {
      modShield = null;
      modShieldLayerId = null;
      return;
    }
    const shield = doc.createElement("div");
    shield.className = "nl-mod-shield";
    shield.setAttribute("aria-hidden", "true");
    shield.dataset.nlPart = "mod-shield";
    if (modSuspended) shield.style.pointerEvents = "none";
    layerEl.appendChild(shield);
    modShield = shield;
    modShieldLayerId = active.id;
  }

  function deepestModifierNodeAt(clientX: number, clientY: number): NodeId | null {
    const docNow = host.getDoc();
    const active = activeLayer(docNow);
    if (!active || !isLayerLive(active) || !isLayerInteractive(active)) return null;
    const stack =
      typeof doc.elementsFromPoint === "function" ? doc.elementsFromPoint(clientX, clientY) : [];
    const candidates: Element[] = [];
    for (const raw of stack) {
      if (raw instanceof Element) candidates.push(raw);
    }
    if (candidates.length === 0 && typeof doc.elementFromPoint === "function") {
      const under = doc.elementFromPoint(clientX, clientY);
      if (under instanceof Element) candidates.push(under);
    }
    for (const raw of candidates) {
      if (!host.root.contains(raw)) continue;
      if (raw.closest(".layers-panel")) return null;
      if (
        raw.closest(
          ".nl-mod-shield, .nl-splitter, .nl-drag-ghost, .nl-drop-hint, .nl-drop-indicator, .nl-drop-line, .nl-popout-hint, .nl-pipe-settings, .nl-settings-panel",
        )
      ) {
        continue;
      }
      const nodeEl = raw.closest<HTMLElement>(".nl-pane, .nl-pipe");
      if (!nodeEl) continue;
      const id = nodeEl.dataset.nodeId;
      if (!id) continue;
      const layer = layerOfNode(docNow, id);
      if (!layer || layer.id !== active.id) continue;
      return id;
    }
    return null;
  }

  function modifierPathAt(clientX: number, clientY: number): NodeId[] {
    const docNow = host.getDoc();
    const active = activeLayer(docNow);
    if (!active) return [];
    const deepest = deepestModifierNodeAt(clientX, clientY);
    if (!deepest) return [];
    const path: NodeId[] = [];
    let cursor: NodeId | null = deepest;
    const seen = new Set<NodeId>();
    while (cursor && cursor !== active.rootId && !seen.has(cursor)) {
      seen.add(cursor);
      if (!docNow.nodes[cursor]) break;
      path.push(cursor);
      const position = findNodePosition(docNow, cursor);
      if (!position) break;
      if (position.parentId === active.rootId) break;
      cursor = position.parentId;
    }
    return path;
  }

  function refreshModifierTarget(preserveSelection = true): void {
    if (!modActive) return;
    const docNow = host.getDoc();
    const active = activeLayer(docNow);
    if (!active || !isLayerLive(active) || !isLayerInteractive(active)) {
      clearModifierState();
      return;
    }
    const previous = modTargetId;
    const nextPath = modifierPathAt(modLastX, modLastY);
    let next: NodeId | null = null;
    if (preserveSelection && previous && nextPath.includes(previous)) next = previous;
    else if (nextPath.length > 0) next = nextPath[0]!;
    modPath = nextPath;
    setModTarget(next);
  }

  function activateModifier(
    clientX?: number,
    clientY?: number,
    target?: EventTarget | null,
  ): boolean {
    if (!canModifierActivate(target)) return false;
    if (clientX !== undefined && clientY !== undefined) {
      modLastX = clientX;
      modLastY = clientY;
      modHasPointer = true;
    }
    modActive = true;
    modSuspended = false;
    host.root.dataset.modActive = "true";
    ensureModShield();
    if (modHasPointer) refreshModifierTarget(true);
    else setModTarget(null);
    return true;
  }

  function clearModifierState(): void {
    modActive = false;
    modSuspended = false;
    clearModHighlight();
    modPath = [];
    modTargetId = null;
    modShield?.remove();
    modShield = null;
    modShieldLayerId = null;
    delete host.root.dataset.modActive;
  }

  function handleModifierWheel(event: WheelEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!modActive) return;
    modLastX = event.clientX;
    modLastY = event.clientY;
    modHasPointer = true;
    ensureModShield();
    refreshModifierTarget(true);
    if (modPath.length === 0) return;
    let index = modTargetId ? modPath.indexOf(modTargetId) : -1;
    if (index < 0) index = 0;
    if (event.deltaY < 0) index = Math.min(modPath.length - 1, index + 1);
    else if (event.deltaY > 0) index = Math.max(0, index - 1);
    setModTarget(modPath[index] ?? null);
  }

  function armModContextMenuSuppression(): void {
    suppressModContextMenu = true;
    if (modContextMenuTimer !== null) win.clearTimeout(modContextMenuTimer);
    modContextMenuTimer = win.setTimeout(() => {
      suppressModContextMenu = false;
      modContextMenuTimer = null;
    }, 250);
  }

  function releasePointerCaptureSafe(element: HTMLElement, pointerId: number): void {
    try {
      if (
        typeof element.hasPointerCapture === "function" &&
        typeof element.releasePointerCapture === "function" &&
        element.hasPointerCapture(pointerId)
      ) {
        element.releasePointerCapture(pointerId);
      }
    } catch {
      // already released
    }
  }

  function resumeModifierAfterGesture(): void {
    modSuspended = false;
    if (modShield) modShield.style.pointerEvents = "";
    if (!modActive) return;
    if (modifierKey && modifierHeld && canModifierActivate()) {
      ensureModShield();
      refreshModifierTarget(true);
    } else {
      clearModifierState();
    }
  }

  function finishModResize(commit: boolean): void {
    const state = modResize;
    if (!state) return;
    modResize = null;
    releasePointerCaptureSafe(state.grabEl, state.pointerId);
    host.previewSizes(null);
    host.setResizing(false);
    if (
      commit &&
      state.moved &&
      (state.mainChanged || state.crossChanged)
    ) {
      const entry: { nodeId: NodeId; size?: number; crossSize?: number } = {
        nodeId: state.nodeId,
      };
      if (state.mainChanged) entry.size = Math.round(state.main);
      if (state.crossChanged) entry.crossSize = Math.round(state.cross);
      if (entry.size !== undefined || entry.crossSize !== undefined) {
        host.emit({ type: "resize-nodes", sizes: [entry] });
      }
    }
    armModContextMenuSuppression();
    if (modActive && !modSuspended) {
      if (modifierKey && modifierHeld) {
        ensureModShield();
        refreshModifierTarget(true);
      } else {
        clearModifierState();
      }
    }
  }

  function beginModifierDrag(event: PointerEvent): boolean {
    if (!modTargetId || !dragEnabled) return false;
    if (drag || resize || cornerResize || modResize || canvasPan || elementsMove) return false;
    const docNow = host.getDoc();
    const node = docNow.nodes[modTargetId];
    if (!node || isRootPipe(docNow, modTargetId)) return false;
    const position = findNodePosition(docNow, modTargetId);
    if (!position) return false;
    const parent = docNow.nodes[position.parentId];
    if (!parent || parent.kind !== "pipe") return false;
    event.preventDefault();
    event.stopPropagation();
    suppressNextClick();
    modSuspended = true;
    clearModHighlight();
    if (modShield) modShield.style.pointerEvents = "none";
    const grabEl = host.getNodeElement(modTargetId) ?? host.root;
    createNodeDragState({
      pointerId: event.pointerId,
      pointerType: "mouse",
      source: "mod",
      nodeId: modTargetId,
      isPipe: node.kind === "pipe",
      sourcePipeId: position.parentId,
      grabEl,
      label:
        node.kind === "pane" ? (node.title ?? node.id) : (node.label ?? node.id),
      startClientX: event.clientX,
      startClientY: event.clientY,
      mode: "mouse",
      dragEnabled: true,
      scrollEl: null,
      scrollAxis: "x",
      startScroll: 0,
    });
    return true;
  }

  function beginModifierResize(event: PointerEvent): boolean {
    if (!modTargetId) return false;
    if (drag || resize || cornerResize || modResize || canvasPan || elementsMove) return false;
    const docNow = host.getDoc();
    const nodeId = modTargetId;
    const node = docNow.nodes[nodeId];
    if (!node || isRootPipe(docNow, nodeId)) return false;
    const position = findNodePosition(docNow, nodeId);
    if (!position) return false;
    const parentNode = docNow.nodes[position.parentId];
    if (!parentNode || parentNode.kind !== "pipe") return false;
    const geometry = host.getGeometry();
    const box = geometry.byId.get(nodeId);
    if (!box) return false;
    const parentBox = geometry.byId.get(position.parentId);
    const mainAxis: "x" | "y" =
      parentBox?.flowAxis === "x" || parentBox?.flowAxis === "y"
        ? parentBox.flowAxis
        : parentNode.flowAxis;
    const crossAxis: "x" | "y" = mainAxis === "x" ? "y" : "x";
    const bounds = host.getBounds();
    const mainLimits = nodeSizeLimits(node, mainAxis, bounds);
    const crossLimits = nodeSizeLimits(node, crossAxis, bounds);
    const parentInner = parentBox?.inner;
    const crossCap = parentInner
      ? crossAxis === "x"
        ? parentInner.width
        : parentInner.height
      : Number.POSITIVE_INFINITY;
    const crossMax = Math.min(
      crossLimits.max,
      Math.max(crossLimits.min, crossCap),
    );
    const startMain = mainAxis === "x" ? box.width : box.height;
    const startCross = crossAxis === "x" ? box.width : box.height;
    event.preventDefault();
    event.stopPropagation();
    armModContextMenuSuppression();
    const grabEl = host.getNodeElement(nodeId) ?? host.root;
    modResize = {
      pointerId: event.pointerId,
      pointerType: "mouse",
      grabEl,
      nodeId,
      parentId: position.parentId,
      mainAxis,
      crossAxis,
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      startMain,
      startCross,
      mainMin: mainLimits.min,
      mainMax: mainLimits.max,
      crossMin: crossLimits.min,
      crossMax,
      main: startMain,
      cross: startCross,
      mainChanged: false,
      crossChanged: false,
      moved: false,
    };
    try {
      grabEl.setPointerCapture?.(event.pointerId);
    } catch {
      // best effort
    }
    return true;
  }

  function updateModifierResize(state: ModResizeState, event: PointerEvent): void {
    state.lastClientX = event.clientX;
    state.lastClientY = event.clientY;
    event.preventDefault();
    const dx = event.clientX - state.startClientX;
    const dy = event.clientY - state.startClientY;
    if (!state.moved) {
      if (Math.hypot(dx, dy) < threshold) return;
      state.moved = true;
      host.setResizing(true);
    }
    const mainRaw = Math.round(state.startMain + (state.mainAxis === "x" ? dx : dy));
    const crossRaw = Math.round(state.startCross + (state.crossAxis === "x" ? dx : dy));
    const main = Math.max(state.mainMin, Math.min(state.mainMax, mainRaw));
    const cross = Math.max(state.crossMin, Math.min(state.crossMax, crossRaw));
    state.main = main;
    state.cross = cross;
    state.mainChanged = Math.abs(main - state.startMain) >= 0.5;
    state.crossChanged = Math.abs(cross - state.startCross) >= 0.5;
    if (!state.mainChanged && !state.crossChanged) {
      host.previewSizes(null);
      return;
    }
    const entry: { nodeId: NodeId; size?: number; crossSize?: number } = {
      nodeId: state.nodeId,
    };
    if (state.mainChanged) entry.size = main;
    if (state.crossChanged) entry.crossSize = cross;
    host.previewSizes([entry]);
  }

  function resolveLinkedLayerTargets(docNow: LayoutDoc): LayerId[] {
    const raw = host.getMoveLinkedLayers?.();
    if (!raw || raw.length === 0) return [];
    const seen = new Set<LayerId>();
    const result: LayerId[] = [];
    for (const id of raw) {
      if (seen.has(id)) continue;
      const layer = docNow.layers.find((item) => item.id === id);
      if (!layer) continue;
      if (layer.detached === true) continue;
      if (isLayerWindowMaximized(layer) || isLayerWindowMinimized(layer)) continue;
      seen.add(id);
      result.push(layer.id);
    }
    return result;
  }

  function canStartAltMiddleGesture(event: PointerEvent, target: Element | null): boolean {
    if (
      canvasPan ||
      elementsMove ||
      drag ||
      resize ||
      cornerResize ||
      modResize ||
      windowDrag ||
      windowResize
    ) {
      return false;
    }
    if (presentation === "document" || inputExclusive) return false;
    if ((event.pointerType || "mouse") !== "mouse") return false;
    if (!event.altKey) return false;
    if (target) {
      if (
        target.closest(
          ".layers-panel, .nl-pipe-settings, .nl-settings-panel, .nl-drag-ghost, .nl-drop-hint, .nl-drop-indicator, .nl-drop-line, .nl-popout-hint",
        )
      ) {
        return false;
      }
      if (isInteractiveTarget(target)) return false;
      const paneEl = target.closest<HTMLElement>(".nl-pane");
      const paneId = paneEl?.dataset.nodeId ?? paneEl?.dataset.paneId;
      if (paneId && host.isPaneExclusive(paneId)) return false;
    }
    const docNow = host.getDoc();
    if (
      resolveInputPriority(docNow, pipeScopeForTarget(target ?? null)).gestures[0] !== "layout"
    ) {
      return false;
    }
    if (target && gesturesYieldToPane(target, docNow)) return false;
    return true;
  }

  function emitCommandBatch(commands: readonly LayoutCommand[]): void {
    if (commands.length === 0) return;
    if (host.emitBatch) {
      host.emitBatch(commands);
      return;
    }
    for (const command of commands) host.emit(command);
  }

  function finishElementsMove(commit: boolean): void {
    const state = elementsMove;
    if (!state) return;
    elementsMove = null;
    releasePointerCaptureSafe(state.grabEl, state.pointerId);
    delete host.root.dataset.elementsMoving;
    host.previewLayerWorlds?.(null);
    if (!commit || !state.moved) return;
    const plan = planElementsMove(
      host.getDoc(),
      state.targets,
      { dx: state.lastDx, dy: state.lastDy },
      { round: true },
    );
    emitCommandBatch(plan.commands);
  }

  function beginElementsMove(event: PointerEvent, target: Element | null): boolean {
    if (!canStartAltMiddleGesture(event, target)) return false;
    const linkedIds = resolveLinkedLayerTargets(host.getDoc());
    if (linkedIds.length === 0) return false;
    event.preventDefault();
    event.stopPropagation();
    if (modActive) clearModifierState();
    host.cancelCanvasCameraAnimation?.();
    elementsMove = {
      pointerId: event.pointerId,
      grabEl: host.root,
      targets: linkedIds.map((layerId) => ({ kind: "layer", layerId })),
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastDx: 0,
      lastDy: 0,
      moved: false,
    };
    host.root.dataset.elementsMoving = "true";
    try {
      host.root.setPointerCapture?.(event.pointerId);
    } catch {
      // best effort
    }
    return true;
  }

  function updateElementsMove(state: ElementsMoveState, event: PointerEvent): void {
    event.preventDefault();
    const dx = event.clientX - state.startClientX;
    const dy = event.clientY - state.startClientY;
    state.lastDx = dx;
    state.lastDy = dy;
    if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) state.moved = true;
    const plan = planElementsMove(
      host.getDoc(),
      state.targets,
      { dx, dy },
      { round: false },
    );
    host.previewLayerWorlds?.(plan.layerPreviews);
  }

  function finishCanvasPan(): void {
    const state = canvasPan;
    if (!state) return;
    canvasPan = null;
    releasePointerCaptureSafe(state.grabEl, state.pointerId);
    delete host.root.dataset.canvasPanning;
  }

  function beginCanvasPan(event: PointerEvent, target: Element | null): boolean {
    if (!canStartAltMiddleGesture(event, target)) return false;
    if (typeof host.getCanvasCamera !== "function" || typeof host.setCanvasCamera !== "function") {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    host.cancelCanvasCameraAnimation?.();
    const startCamera = host.getCanvasCamera() ?? { x: 0, y: 0 };
    canvasPan = {
      pointerId: event.pointerId,
      grabEl: host.root,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startCamera: { x: startCamera.x, y: startCamera.y },
    };
    host.root.dataset.canvasPanning = "true";
    try {
      host.root.setPointerCapture?.(event.pointerId);
    } catch {
      // best effort
    }
    return true;
  }

  function updateCanvasPan(state: CanvasPanState, event: PointerEvent): void {
    event.preventDefault();
    const camera = {
      x: state.startCamera.x - (event.clientX - state.startClientX),
      y: state.startCamera.y - (event.clientY - state.startClientY),
    };
    host.setCanvasCamera?.(camera);
  }

  // --- window layer drag / resize ----------------------------------------

  function restoreWindowResizeStyle(state: WindowResizeState): void {
    state.layerEl.style.width = state.originalWidth;
    state.layerEl.style.height = state.originalHeight;
    if (state.trackEl) {
      state.trackEl.style.width = state.originalTrackWidth;
      state.trackEl.style.height = state.originalTrackHeight;
    }
  }

  function finishWindowResize(commit: boolean): void {
    const state = windowResize;
    if (!state) return;
    windowResize = null;
    releasePointerCaptureSafe(state.grabEl, state.pointerId);
    restoreWindowResizeStyle(state);
    if (!commit || !state.moved) return;
    const width = Math.round(state.width);
    const height = Math.round(state.height);
    if (
      width === Math.round(state.startWidth) &&
      height === Math.round(state.startHeight)
    ) {
      return;
    }
    host.emit({
      type: "set-layer-window",
      layerId: state.layerId,
      window: { width, height },
    });
  }

  function beginWindowResize(
    event: PointerEvent,
    handle: HTMLElement,
    layer: Layer,
    layerEl: HTMLElement,
    layerId: LayerId,
  ): boolean {
    if (!resizeEnabled) return false;
    if (
      drag ||
      resize ||
      cornerResize ||
      modResize ||
      canvasPan ||
      elementsMove ||
      windowDrag ||
      windowResize
    ) {
      return false;
    }
    const layerWindow = resolveLayerWindow(layer);
    if (!layerWindow || layerWindow.state !== undefined) return false;
    const direction = handle.dataset.windowResize;
    if (direction !== "e" && direction !== "s" && direction !== "se") return false;
    event.preventDefault();
    event.stopPropagation();
    if (modActive) clearModifierState();
    const trackEl = layerEl.querySelector<HTMLElement>(".nl-layer-track");
    windowResize = {
      pointerId: event.pointerId,
      grabEl: handle,
      layerId,
      layerEl,
      trackEl,
      direction,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWidth: layerWindow.width,
      startHeight: layerWindow.height,
      width: layerWindow.width,
      height: layerWindow.height,
      moved: false,
      originalWidth: layerEl.style.width,
      originalHeight: layerEl.style.height,
      originalTrackWidth: trackEl?.style.width ?? "",
      originalTrackHeight: trackEl?.style.height ?? "",
    };
    capturePointer(handle, event.pointerId);
    return true;
  }

  function updateWindowResize(state: WindowResizeState, event: PointerEvent): void {
    event.preventDefault();
    const dx = event.clientX - state.startClientX;
    const dy = event.clientY - state.startClientY;
    const width =
      state.direction === "s"
        ? state.startWidth
        : Math.max(WINDOW_MIN_WIDTH, state.startWidth + dx);
    const height =
      state.direction === "e"
        ? state.startHeight
        : Math.max(WINDOW_MIN_HEIGHT, state.startHeight + dy);
    state.width = width;
    state.height = height;
    if (
      Math.abs(width - state.startWidth) >= 0.5 ||
      Math.abs(height - state.startHeight) >= 0.5
    ) {
      state.moved = true;
    }
    state.layerEl.style.width = px(width);
    state.layerEl.style.height = px(height);
    if (state.trackEl) {
      state.trackEl.style.width = px(width);
      state.trackEl.style.height = px(height);
    }
  }

  function finishWindowDrag(commit: boolean): void {
    const state = windowDrag;
    if (!state) return;
    windowDrag = null;
    releasePointerCaptureSafe(state.grabEl, state.pointerId);
    delete host.root.dataset.windowDrag;
    if (state.linkedTargets) {
      host.previewLayerWorlds?.(null);
      if (!commit || !state.moved) return;
      suppressNextClick();
      const plan = planElementsMove(
        host.getDoc(),
        state.linkedTargets,
        { dx: state.lastDx, dy: state.lastDy },
        { round: true },
      );
      emitCommandBatch(plan.commands);
      return;
    }
    if (host.previewLayerWorlds) {
      host.previewLayerWorlds(null);
    } else {
      state.layerEl.style.left = state.originalLeft;
      state.layerEl.style.top = state.originalTop;
    }
    if (!commit || !state.moved) return;
    suppressNextClick();
    const x = Math.round(state.x);
    const y = Math.round(state.y);
    if (x === Math.round(state.startWorldX) && y === Math.round(state.startWorldY)) return;
    host.emit({
      type: "set-layer-world",
      layerId: state.layerId,
      world: { x, y },
    });
  }

  function beginWindowDrag(
    event: PointerEvent,
    layer: Layer,
    layerEl: HTMLElement,
    layerId: LayerId,
  ): boolean {
    if (!dragEnabled) return false;
    if (
      drag ||
      resize ||
      cornerResize ||
      modResize ||
      canvasPan ||
      elementsMove ||
      windowDrag ||
      windowResize
    ) {
      return false;
    }
    const layerWindow = resolveLayerWindow(layer);
    if (!layerWindow || layerWindow.state !== undefined) return false;
    if (!isLayerInteractive(layer)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (modActive) clearModifierState();
    const docNow = host.getDoc();
    const linkedIds = resolveLinkedLayerTargets(docNow);
    const linkedTargets: MoveTarget[] | null =
      linkedIds.includes(layerId) && linkedIds.length > 1
        ? linkedIds.map((id) => ({ kind: "layer", layerId: id }))
        : null;
    const world = resolveLayerWorld(layer);
    const state: WindowDragState = {
      pointerId: event.pointerId,
      grabEl: layerEl,
      layerId,
      layerEl,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startWorldX: world.x,
      startWorldY: world.y,
      x: world.x,
      y: world.y,
      lastDx: 0,
      lastDy: 0,
      moved: false,
      originalLeft: layerEl.style.left,
      originalTop: layerEl.style.top,
      linkedTargets,
    };
    windowDrag = state;
    host.root.dataset.windowDrag = "true";
    capturePointer(layerEl, event.pointerId);
    const active = activeLayer(docNow);
    if (active?.id !== layer.id) {
      host.emit({ type: "focus-layer", layerId: layer.id });
    }
    return true;
  }

  function updateWindowDrag(state: WindowDragState, event: PointerEvent): void {
    event.preventDefault();
    const dx = event.clientX - state.startClientX;
    const dy = event.clientY - state.startClientY;
    const x = state.startWorldX + dx;
    const y = state.startWorldY + dy;
    state.x = x;
    state.y = y;
    state.lastDx = dx;
    state.lastDy = dy;
    if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
      state.moved = true;
    }
    if (state.linkedTargets) {
      const plan = planElementsMove(
        host.getDoc(),
        state.linkedTargets,
        { dx, dy },
        { round: false },
      );
      host.previewLayerWorlds?.(plan.layerPreviews);
      return;
    }
    if (host.previewLayerWorlds) {
      host.previewLayerWorlds({ [state.layerId]: { x, y } });
    } else {
      state.layerEl.style.left = px(x);
      state.layerEl.style.top = px(y);
    }
  }

  // --- resize edge highlighting ------------------------------------------
  // Visual state lives as classes/attrs on the real pane/pipe nodes; CSS
  // pseudo-elements draw the dashed outline/fade, so it follows native scroll,
  // transform transitions, resize previews, expand/fill synthetic geometry
  // without JS copying geometry or creating per-frame overlay divs.

  function clearEdgeHighlightClasses(): void {
    for (const node of edgeHighlightTargets) {
      node.classList.remove(
        "is-edge-target",
        "is-edge-peer",
        "is-edge-fade",
        "is-edge-active-target",
        "is-edge-pair",
      );
      delete node.dataset.edgeRole;
      delete node.dataset.edgeDir;
      delete node.dataset.edgeSide;
      node.style.removeProperty("--_nl-edge-pair-gap");
    }
    edgeHighlightTargets = [];
  }

  function clearEdgeHighlight(): void {
    clearEdgeHighlightClasses();
    host.root.classList.remove("is-edge-active");
    delete host.root.dataset.edgeMode;
    delete host.root.dataset.edgeAxis;
  }

  function markEdgeTarget(
    nodeId: NodeId,
    role: "peer" | "active" | "adjust",
    dir?: "left" | "right" | "up" | "down",
  ): void {
    const node = host.getNodeElement(nodeId);
    if (!node) return;
    node.classList.add("is-edge-target");
    if (role === "peer") node.classList.add("is-edge-peer");
    else node.classList.add("is-edge-fade");
    if (role === "active") node.classList.add("is-edge-active-target");
    node.dataset.edgeRole = role;
    if (dir) node.dataset.edgeDir = dir;
    else delete node.dataset.edgeDir;
    edgeHighlightTargets.push(node);
  }

  function edgeTrailingDir(axis: "x" | "y"): "right" | "down" {
    return axis === "x" ? "right" : "down";
  }

  function edgeLeadingDir(axis: "x" | "y"): "left" | "up" {
    return axis === "x" ? "left" : "up";
  }

  function fadeDirFor(
    target: NodeBox,
    activeBox: NodeBox | undefined,
    axis: "x" | "y",
  ): "left" | "right" | "up" | "down" {
    if (!activeBox) return axis === "x" ? "right" : "down";
    const acx = activeBox.x + activeBox.width / 2;
    const acy = activeBox.y + activeBox.height / 2;
    const cx = target.x + target.width / 2;
    const cy = target.y + target.height / 2;
    if (Math.abs(acx - cx) >= Math.abs(acy - cy)) {
      if (Math.abs(acx - cx) < 0.5) return axis === "x" ? "right" : "down";
      return acx < cx ? "left" : "right";
    }
    return acy < cy ? "up" : "down";
  }

  /**
   * Highlight the region that an edge drag would resize using node-local CSS:
   * - `resize`: peer sibling gets a rounded dashed box; the active-side node
   *   gets a rounded dashed fade toward the active pane.
   * - `extend` (or trailing): adjusted node gets the same dashed fade toward
   *   the active side (even when the active pane lives inside a pipe).
   */
  function applyEdgeHighlight(): void {
    clearEdgeHighlight();
    if (hoveredEdge && !hoveredEdge.isConnected) hoveredEdge = null;
    const edge = resize?.grabEl ?? hoveredEdge;
    if (!edge) return;
    if (!edge.isConnected) {
      if (hoveredEdge === edge) hoveredEdge = null;
      return;
    }
    const nodeId = edge.dataset.nodeId;
    const axis = edge.dataset.axis === "y" ? "y" : "x";
    if (!nodeId) return;
    const geometry = host.getGeometry();
    const box = geometry.byId.get(nodeId);
    if (!box?.parentId) return;
    const parentBox = geometry.byId.get(box.parentId);
    if (!parentBox || parentBox.kind !== "pipe") return;
    const visible = parentBox.childIds
      .map((childId) => geometry.byId.get(childId))
      .filter((child): child is NodeBox => child !== undefined && !child.hidden);
    const index = visible.findIndex((child) => child.id === nodeId);
    if (index < 0) return;
    const trailing = edge.dataset.trailing === "true" || index === visible.length - 1;
    const nextBox = trailing ? undefined : visible[index + 1];
    const docNow = host.getDoc();
    const mode = resize
      ? resize.mode
      : trailing
        ? "push"
        : (parentBox.resizeMode ?? resolveResizeMode(docNow, parentBox.id));
    const activePaneId = activeLayer(docNow)?.activePaneId ?? null;
    const activeBox = activePaneId ? geometry.byId.get(activePaneId) : undefined;
    const containsActive = (id: NodeId): boolean =>
      activePaneId !== null && isAncestor(docNow, id, activePaneId);
    if (edge.dataset.resizeField === "crossSize") {
      const activeInside = containsActive(nodeId);
      markEdgeTarget(
        nodeId,
        activeInside ? "active" : "adjust",
        axis === "y" ? "down" : "right",
      );
      host.root.classList.add("is-edge-active");
      host.root.dataset.edgeMode = "push";
      return;
    }

    if (mode === "split" && nextBox) {
      const beforeActive = containsActive(nodeId);
      const afterActive = containsActive(nextBox.id);
      // The edge belongs to the previous node (trailing side); the next node
      // sees it on its leading side. When the active pane lives inside the
      // target, the fade points toward that edge (e.g. resizing a vertical
      // pipe from its right border fades the right half, independent of which
      // pane inside the pipe is active).
      markEdgeTarget(
        nodeId,
        beforeActive ? "active" : "peer",
        beforeActive ? edgeTrailingDir(axis) : undefined,
      );
      markEdgeTarget(
        nextBox.id,
        afterActive ? "active" : "peer",
        afterActive ? edgeLeadingDir(axis) : undefined,
      );
      // Connected-pair bbox: mark both adjacent nodes (and the gap) so CSS can
      // draw one outer rounded dashed frame across the pair.
      const pairGap = parentBox.gap ?? geometry.options.gap;
      host.root.dataset.edgeAxis = axis;
      for (const [indexSide, id] of [
        ["trailing", nodeId],
        ["leading", nextBox.id],
      ] as const) {
        const pairEl = host.getNodeElement(id);
        if (!pairEl) continue;
        pairEl.classList.add("is-edge-pair");
        pairEl.dataset.edgeSide = indexSide;
        pairEl.style.setProperty("--_nl-edge-pair-gap", `${pairGap}px`);
      }
    } else {
      const activeInside = containsActive(nodeId);
      markEdgeTarget(
        nodeId,
        activeInside ? "active" : "adjust",
        activeInside ? edgeTrailingDir(axis) : fadeDirFor(box, activeBox, axis),
      );
    }
    host.root.classList.add("is-edge-active");
    host.root.dataset.edgeMode = mode;
  }

  function isEmbeddedSettingsSurface(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    if (target.closest(".nl-pipe-settings")) return true;
    const nested = target.closest(".nl-settings-mount");
    return nested !== null && nested !== host.root;
  }

  const onPointerOver = (event: PointerEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    if (event.pointerType === "touch") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const edge = target.closest<HTMLElement>(".nl-splitter");
    if (!edge) return;
    hoveredEdge = edge;
    if (!resize) applyEdgeHighlight();
  };

  const onPointerOut = (event: PointerEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    if (event.pointerType === "touch") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const edge = target.closest<HTMLElement>(".nl-splitter");
    if (!edge) return;
    const related = event.relatedTarget;
    if (related instanceof Node && edge.contains(related)) return;
    if (hoveredEdge === edge) {
      hoveredEdge = null;
      if (!resize) applyEdgeHighlight();
    }
  };

  function cyclePipeTab(pipeId: NodeId, step: number): boolean {
    const docNow = host.getDoc();
    const pipe = docNow.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe" || pipe.children.length === 0) return false;
    const layer = activeLayer(docNow);
    if (!layer) return false;
    const activePane = layer.activePaneId;
    const current =
      activePane !== null
        ? pipe.children.findIndex((id) => isAncestor(docNow, id, activePane))
        : -1;
    const count = pipe.children.length;
    const index =
      current < 0
        ? step > 0
          ? 0
          : count - 1
        : ((current + step) % count + count) % count;
    const childId = pipe.children[index]!;
    const paneId = focusTargetInSubtree(docNow, layer, childId);
    if (!paneId) return false;
    host.activate(paneId, { by: "wheel", camera: "nearest", closeSettings: true });
    return true;
  }

  function closeStripTab(childId: NodeId): void {
    const docNow = host.getDoc();
    const node = docNow.nodes[childId];
    if (!node) return;
    const command: LayoutCommand =
      node.kind === "pane"
        ? { type: "remove-pane", paneId: childId }
        : node.kind === "stack"
          ? { type: "remove-stack", stackId: childId }
          : { type: "remove-pipe", pipeId: childId };
    if (validateCommand(docNow, command) !== null) return;
    host.emit(command);
  }

  // --- corner diagonal resize ---------------------------------------------

  function cornerHitSize(): number {
    // Larger diagonal corner zone (still skips explicit drag handles/interactive
    // controls) so grabbing a corner is forgiving next to the wider edge band.
    return Math.max(12, readVar(host.root, "--layout-control-size", 32) * 0.55);
  }

  function findCornerNode(clientX: number, clientY: number): { nodeId: NodeId; corner: string } | null {
    const hit = cornerHitSize();
    const top = doc.elementFromPoint(clientX, clientY);
    // Explicit/opted-in drag handles (title text, custom title slot, badges)
    // always drag/click the pane instead of starting a diagonal corner resize.
    if (top instanceof Element && top.closest("[data-drag-handle]")) return null;
    const stack = typeof doc.elementsFromPoint === "function" ? doc.elementsFromPoint(clientX, clientY) : [];
    for (const raw of stack) {
      if (!(raw instanceof HTMLElement)) continue;
      if (raw.closest(".nl-pipe-settings")) continue;
      if (!raw.matches(".nl-pane, .nl-pipe")) continue;
      if (raw.classList.contains("is-root") || raw.classList.contains("is-tab-hidden")) continue;
      const nodeId = raw.dataset.nodeId ?? raw.dataset.paneId;
      if (!nodeId) continue;
      const rect = raw.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const left = clientX - rect.left <= hit;
      const right = rect.right - clientX <= hit;
      const top = clientY - rect.top <= hit;
      const bottom = rect.bottom - clientY <= hit;
      if ((left || right) && (top || bottom)) {
        return { nodeId, corner: `${top ? "n" : "s"}${left ? "w" : "e"}` };
      }
    }
    return null;
  }

  function setCornerCursor(cursor: "nwse" | "nesw" | null): void {
    if (cursor) host.root.dataset.cornerCursor = cursor;
    else delete host.root.dataset.cornerCursor;
  }

  function cornerCursorFor(corner: string): "nwse" | "nesw" {
    return corner === "nw" || corner === "se" ? "nwse" : "nesw";
  }

  function updateCornerCursor(event: PointerEvent): void {
    if (drag || resize || cornerResize) return;
    const target = event.target as Element | null;
    if (
      event.pointerType === "touch" ||
      !(target instanceof Element) ||
      !host.root.contains(target) ||
      isInteractiveTarget(target) ||
      Boolean(target.closest("[data-drag-handle]"))
    ) {
      setCornerCursor(null);
      return;
    }
    const corner = findCornerNode(event.clientX, event.clientY);
    setCornerCursor(corner ? cornerCursorFor(corner.corner) : null);
  }

  function beginCornerResize(
    event: PointerEvent,
    nodeId: NodeId,
    grabEl: HTMLElement,
    corner: string,
  ): boolean {
    if (!resizeEnabled) return false;
    if (modActive) clearModifierState();
    const docNow = host.getDoc();
    const geometry = host.getGeometry();
    const bounds = host.getBounds();
    const targets: CornerAxisTarget[] = [];
    const originalBox = geometry.byId.get(nodeId);
    for (const axis of ["x", "y"] as const) {
      let box = originalBox;
      let targetBox: NodeBox | undefined;
      let parentBox: NodeBox | undefined;
      let field: "size" | "crossSize" = "size";
      while (box?.parentId) {
        const parent = geometry.byId.get(box.parentId);
        if (!parent || parent.flowAxis === null) break;
        if (parent.flowAxis === axis) {
          targetBox = box;
          parentBox = parent;
          break;
        }
        box = parent;
      }
      // No ancestor pipe flows on this axis: resize the node's own cross-axis
      // extent (e.g. direct pane in a horizontal root adjusting its height
      // without a nested wrapper pipe).
      if ((!targetBox || !parentBox) && originalBox?.parentId) {
        const parent = geometry.byId.get(originalBox.parentId);
        if (parent && parent.flowAxis !== axis) {
          targetBox = originalBox;
          parentBox = parent;
          field = "crossSize";
        }
      }
      if (!targetBox || !parentBox) continue;
      const node = docNow.nodes[targetBox.id];
      if (!node || !parentPipeOf(docNow, targetBox.id)) continue;
      const targetEl = host.getNodeElement(targetBox.id);
      const rect = targetEl?.getBoundingClientRect();
      const trailing = rect
        ? axis === "x"
          ? event.clientX >= rect.left + rect.width / 2
          : event.clientY >= rect.top + rect.height / 2
        : true;
      const limits = nodeSizeLimits(node, axis, bounds);
      const startExtent = axis === "x" ? targetBox.width : targetBox.height;
      let max = limits.max;
      if (field === "crossSize" && parentBox.kind === "pipe") {
        const parentCross = axis === "x" ? parentBox.inner.width : parentBox.inner.height;
        max = Math.min(max, Math.max(limits.min, parentCross));
      }
      targets.push({
        nodeId: targetBox.id,
        axis,
        field,
        startExtent,
        sign: trailing ? 1 : -1,
        min: limits.min,
        max,
        size: startExtent,
      });
    }
    if (targets.length === 0) return false;
    event.preventDefault();
    event.stopPropagation();
    cornerResize = {
      pointerId: event.pointerId,
      grabEl,
      startClientX: event.clientX,
      startClientY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      targets,
      moved: false,
    };
    setCornerCursor(cornerCursorFor(corner));
    try {
      grabEl.setPointerCapture(event.pointerId);
    } catch {
      // best effort
    }
    return true;
  }

  function updateCornerResize(): void {
    const state = cornerResize;
    if (!state?.moved) return;
    const dx = state.lastClientX - state.startClientX;
    const dy = state.lastClientY - state.startClientY;
    const merged = new Map<NodeId, { nodeId: NodeId; size?: number; crossSize?: number }>();
    for (const target of state.targets) {
      const delta = target.axis === "x" ? dx : dy;
      const desired = Math.round(target.startExtent + target.sign * delta);
      target.size = Math.max(target.min, Math.min(target.max, desired));
      const entry = merged.get(target.nodeId) ?? { nodeId: target.nodeId };
      if (target.field === "crossSize") entry.crossSize = target.size;
      else entry.size = target.size;
      merged.set(target.nodeId, entry);
    }
    host.previewSizes([...merged.values()]);
  }

  function finishCornerResize(commit: boolean): void {
    const state = cornerResize;
    if (!state) return;
    cornerResize = null;
    scheduler.cancel();
    frameQueued = false;
    stopAutoScroll();
    announce("");
    try {
      if (state.grabEl.hasPointerCapture(state.pointerId)) {
        state.grabEl.releasePointerCapture(state.pointerId);
      }
    } catch {
      // already released
    }
    host.previewSizes(null);
    host.setResizing(false);
    setCornerCursor(null);
    if (!commit || !state.moved) return;
    const merged = new Map<NodeId, { nodeId: NodeId; size?: number; crossSize?: number }>();
    for (const target of state.targets) {
      if (Math.abs(target.size - target.startExtent) < 0.5) continue;
      const entry = merged.get(target.nodeId) ?? { nodeId: target.nodeId };
      if (target.field === "crossSize") entry.crossSize = Math.round(target.size);
      else entry.size = Math.round(target.size);
      merged.set(target.nodeId, entry);
    }
    const sizes = [...merged.values()];
    if (sizes.length > 0) host.emit({ type: "resize-nodes", sizes });
  }

  // --- input routing priority / runtime exclusive mode --------------------

  function setInputExclusive(enabled: boolean): void {
    if (inputExclusive === enabled) return;
    inputExclusive = enabled;
    if (enabled) {
      finishModResize(false);
      finishElementsMove(false);
      finishCanvasPan();
      finishWindowResize(false);
      finishWindowDrag(false);
      modifierHeld = false;
      clearModifierState();
      host.root.dataset.inputExclusive = "true";
    } else {
      delete host.root.dataset.inputExclusive;
    }
    if (enabled) {
      const active = activeLayer(host.getDoc())?.activePaneId ?? null;
      const paneEl = active ? host.getPaneElement(active) : null;
      const target =
        paneEl?.querySelector<HTMLElement>("iframe, .nl-pane-content, [tabindex]") ?? paneEl;
      target?.focus({ preventScroll: true });
    }
  }

  function toggleInputExclusive(): void {
    setInputExclusive(!inputExclusive);
  }

  function setPresentation(mode: PresentationMode): void {
    if (presentation === mode) return;
    presentation = mode;
    // Presentation switches always drop any modifier/canvas gesture state.
    finishModResize(false);
    finishElementsMove(false);
    finishCanvasPan();
    finishWindowResize(false);
    finishWindowDrag(false);
    modifierHeld = false;
    clearModifierState();
    if (mode === "document") {
      // Drop any in-flight gesture so no pointer capture / preview survives
      // switching into the read-only document projection.
      nativeBackend?.cancel();
      finishDrag(false);
      finishResize(false);
      finishCornerResize(false);
      stripSwipe = null;
      threeFinger = null;
      hoveredEdge = null;
      applyEdgeHighlight();
      host.root.classList.remove("is-dragging", "is-resizing", "is-edge-active");
      delete host.root.dataset.edgeMode;
    }
    // Native marks (draggable) must reflect presentation immediately even
    // before the next render: clear them in document mode, restore in layout.
    nativeBackend?.syncAfterRender();
  }

  // --- pointer down -------------------------------------------------------

  const onPointerDown = (event: PointerEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    if (event.target instanceof Element && event.target.closest(".layers-panel")) return;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastPointerSeen = true;
    const earlyTarget = event.target as Element | null;
    if (earlyTarget instanceof Element && event.button === 1) {
      // Alt + middle: move linked elements when any are linked, otherwise pan
      // the infinite canvas; non-Alt middle keeps middleClickClose untouched.
      if (beginElementsMove(event, earlyTarget)) return;
      if (beginCanvasPan(event, earlyTarget)) return;
      if (middleClickClose) {
        const chip = earlyTarget.closest<HTMLElement>(CHIPS);
        if (
          chip &&
          !chip.classList.contains("is-settings-tab") &&
          !chip.classList.contains("nl-single-tab-group-header") &&
          chip.dataset.childId
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeStripTab(chip.dataset.childId);
        }
      }
      return;
    }
    if (event.button !== 0 && event.button !== 2) return;
    if (!event.isPrimary) return;
    lastPointerType = event.pointerType || "mouse";
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    if (inputExclusive) return;
    if (gesturesYieldToPane(target, host.getDoc())) return;

    // Modifier gestures: left drag uses the existing drag core; right drag is
    // a free 2D relative resize of the currently selected node. Only mouse
    // pointers participate; wheels still work for depth selection.
    if (
      modifierKey &&
      (modifierPressed(event) || (modActive && modifierHeld)) &&
      (event.pointerType || "mouse") === "mouse" &&
      resolveInputPriority(host.getDoc(), pipeScopeForTarget(target)).gestures[0] === "layout" &&
      canModifierActivate(target)
    ) {
      modifierHeld = true;
      if (!modActive) {
        activateModifier(event.clientX, event.clientY, target);
      } else {
        modLastX = event.clientX;
        modLastY = event.clientY;
        modHasPointer = true;
        ensureModShield();
        refreshModifierTarget(true);
      }
      if (modActive && !modSuspended && modTargetId) {
        if (event.button === 0 && beginModifierDrag(event)) return;
        if (event.button === 2 && beginModifierResize(event)) return;
      }
    }
    if (event.button !== 0) return;

    // The embedded settings panel owns its own pointer/click interactions
    // (width handles, splitters, reorder drags, root link). Never start a doc
    // strip gesture or pointer capture from inside it.
    if (target.closest(".nl-pipe-settings")) return;

    // Window layers: explicit resize handles and the root strip as a drag bar
    // (interactive strip controls keep their own behavior). Runs before strip
    // chip/swipe routing so a window drag never becomes a strip scroll swipe.
    const windowLayerEl = target.closest<HTMLElement>(".nl-layer");
    if (windowLayerEl?.dataset.layerWindow === "true") {
      const layerId = windowLayerEl.dataset.layerId as LayerId | undefined;
      const layer = layerId
        ? host.getDoc().layers.find((item) => item.id === layerId) ?? null
        : null;
      if (layer && layerId) {
        const resizeHandle = target.closest<HTMLElement>("[data-window-resize]");
        if (
          resizeHandle &&
          windowLayerEl.contains(resizeHandle) &&
          beginWindowResize(event, resizeHandle, layer, windowLayerEl, layerId)
        ) {
          return;
        }
        const strip = target.closest<HTMLElement>(".nl-pipe-strip");
        if (strip && windowLayerEl.contains(strip)) {
          const pipeEl = strip.closest<HTMLElement>(".nl-pipe");
          const excluded = target.closest(
            "button, input, textarea, select, a[href], [contenteditable='true'], .nl-pipe-strip-tab, .nl-pipe-strip-label, .nl-pipe-strip-add, [data-no-drag]",
          );
          if (
            pipeEl?.classList.contains("is-root") &&
            !excluded &&
            beginWindowDrag(event, layer, windowLayerEl, layerId)
          ) {
            return;
          }
        }
      }
    }

    // pipeName is both a tab (click → settings) and a drag handle (move pipe).
    const labelEl = target.closest<HTMLElement>(".nl-pipe-strip-label");
    if (labelEl) {
      suppressClick = false;
      const pipeId = labelEl.dataset.pipeId;
      const docNow = host.getDoc();
      const pipe = pipeId ? docNow.nodes[pipeId] : null;
      const position = pipeId ? findNodePosition(docNow, pipeId) : null;
      if (
        dragEnabled &&
        pipeId &&
        pipe?.kind === "pipe" &&
        position &&
        docNow.nodes[position.parentId]?.kind === "pipe"
      ) {
        const pointerType = event.pointerType || "mouse";
        createNodeDragState({
          pointerId: event.pointerId,
          pointerType,
          source: "label",
          nodeId: pipeId,
          isPipe: true,
          sourcePipeId: position.parentId,
          grabEl: labelEl,
          label: pipe.label ?? pipe.id,
          startClientX: event.clientX,
          startClientY: event.clientY,
          mode: pointerType === "mouse" ? "mouse" : "pending",
          dragEnabled:
            dragEnabled &&
            (effectiveDragBackendForPipe(docNow, pipeId) === "pointer" ||
              pointerType !== "mouse"),
          scrollEl: null,
          scrollAxis: "x",
          startScroll: 0,
        });
      }
      return;
    }

    // Strip gestures: chip drag/scroll, background swipe, label/+ buttons.
    const chip = target.closest<HTMLElement>(CHIPS);
    if (chip) {
      suppressClick = false;
      // Embedded settings-panel tabs are protected runtime tabs, never doc chips.
      if (chip.closest(".nl-pipe-settings") || chip.closest(".nl-settings-panel")) return;
      // Custom chip content may embed its own control/opt-out region; keep
      // that interaction local instead of starting a chip drag/activation.
      if (target !== chip) {
        const nested = target.closest(
          "input, textarea, select, button, a[href], [contenteditable='true'], [data-no-drag]",
        );
        if (nested && nested !== chip) return;
      }
      const pipeId = chip.dataset.pipeId;
      const childId = chip.dataset.childId;
      if (!pipeId || !childId) return;
      const tabs = chip.closest<HTMLElement>(".nl-pipe-strip-tabs");
      const pointerType = event.pointerType || "mouse";
      const node = host.getDoc().nodes[childId];
      const scrollAxis = stripScrollAxis(tabs);
      const isGroupHeader = chip.classList.contains("nl-single-tab-group-header");
      const isPipe = isGroupHeader || node?.kind === "pipe";
      createNodeDragState({
        pointerId: event.pointerId,
        pointerType,
        source: "chip",
        nodeId: childId,
        isPipe,
        sourcePipeId: pipeId,
        grabEl: chip,
        label: isGroupHeader && node?.kind === "pipe"
          ? (node.label ?? node.id)
          : (chip.textContent ?? childId),
        startClientX: event.clientX,
        startClientY: event.clientY,
        mode: pointerType === "mouse" ? "mouse" : "pending",
        dragEnabled:
          dragEnabled &&
          (effectiveDragBackendForPipe(
            host.getDoc(),
            pipeId,
          ) === "pointer" ||
            pointerType !== "mouse"),
        scrollEl: tabs,
        scrollAxis,
        startScroll: tabs ? (scrollAxis === "x" ? tabs.scrollLeft : tabs.scrollTop) : 0,
      });
      return;
    }

    const stripButton = target.closest<HTMLElement>(".nl-pipe-strip-add");
    if (stripButton) {
      suppressClick = false;
      return;
    }

    const strip = target.closest<HTMLElement>(".nl-pipe-strip");
    if (strip) {
      suppressClick = false;
      const tabs = strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (!tabs) return;
      const axis = stripScrollAxis(tabs);
      stripSwipe = {
        pointerId: event.pointerId,
        scroller: tabs,
        startClientX: event.clientX,
        startClientY: event.clientY,
        axis,
        startScroll: axis === "x" ? tabs.scrollLeft : tabs.scrollTop,
        moved: false,
      };
      try {
        strip.setPointerCapture(event.pointerId);
      } catch {
        // best effort
      }
      return;
    }

    if (!isInteractiveTarget(target)) {
      const cornerNode = findCornerNode(event.clientX, event.clientY);
      if (cornerNode) {
        const cornerEl =
          host.getNodeElement(cornerNode.nodeId) ??
          target.closest<HTMLElement>(".nl-pane, .nl-pipe") ??
          (target as HTMLElement);
        if (beginCornerResize(event, cornerNode.nodeId, cornerEl, cornerNode.corner)) return;
      }
    }

    const splitter = target.closest<HTMLElement>(".nl-splitter");
    if (splitter && resizeEnabled) {
      beginResize(event, splitter);
      return;
    }

    const paneEl = target.closest<HTMLElement>(".nl-pane");
    if (!paneEl) return;
    const paneId = paneEl.dataset.nodeId ?? paneEl.dataset.paneId;
    if (!paneId) return;

    const inHeader = Boolean(target.closest(".nl-pane-header"));
    if (isInteractiveTarget(target)) return;

    // Focus / activate follows pointerdown so a click feels instant, but a
    // click inside a partially visible pane must not scroll its parent pipe
    // (otherwise repeated clicks alternate top/bottom alignment).
    host.activate(paneId, { by: "pointer", camera: "none" });

    if (!dragEnabled) return;
    const canStart = dragSource === "pane" || inHeader;
    if (!canStart) return;
    if (
      host.isPaneExclusive(paneId) &&
      !inHeader &&
      resolveInputPriority(host.getDoc(), pipeScopeForTarget(paneEl)).gestures[0] === "pane"
    ) {
      return;
    }

    const docNow = host.getDoc();
    const paneNode = docNow.nodes[paneId];
    const panePosition = findNodePosition(docNow, paneId);
    createNodeDragState({
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      source: "pane",
      nodeId: paneId,
      isPipe: false,
      sourcePipeId: panePosition?.parentId ?? paneId,
      grabEl: paneEl,
      label: paneNode?.kind === "pane" ? (paneNode.title ?? paneNode.id) : paneId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      mode: "mouse",
      dragEnabled:
        dragEnabled &&
        (effectiveDragBackendForPipe(host.getDoc(), panePosition?.parentId) === "pointer" ||
          (event.pointerType || "mouse") !== "mouse"),
      scrollEl: null,
      scrollAxis: "x",
      startScroll: 0,
    });
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (isEmbeddedSettingsSurface(event.target) && !drag && !resize) return;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastPointerSeen = true;
    if (
      !drag &&
      !resize &&
      !cornerResize &&
      !modResize &&
      !canvasPan &&
      !windowResize &&
      !windowDrag &&
      !elementsMove &&
      event.target instanceof Element &&
      event.target.closest(".layers-panel")
    ) {
      if (modActive) {
        clearModifierState();
        modifierHeld = false;
      }
      return;
    }
    if (elementsMove && event.pointerId === elementsMove.pointerId) {
      updateElementsMove(elementsMove, event);
      return;
    }
    if (canvasPan && event.pointerId === canvasPan.pointerId) {
      updateCanvasPan(canvasPan, event);
      return;
    }
    if (modResize && event.pointerId === modResize.pointerId) {
      updateModifierResize(modResize, event);
      return;
    }
    if (windowResize && event.pointerId === windowResize.pointerId) {
      updateWindowResize(windowResize, event);
      return;
    }
    if (windowDrag && event.pointerId === windowDrag.pointerId) {
      updateWindowDrag(windowDrag, event);
      return;
    }
    if (modActive) {
      modLastX = event.clientX;
      modLastY = event.clientY;
      modHasPointer = true;
    }
    if (!drag && !resize && !cornerResize) {
      if (modifierKey) {
        if (modifierPressed(event)) {
          const target = event.target;
          if (
            !modActive &&
            target instanceof Element &&
            host.root.contains(target) &&
            canModifierActivate(target)
          ) {
            modifierHeld = true;
            activateModifier(event.clientX, event.clientY, target);
          }
          if (modActive && !modSuspended) {
            modLastX = event.clientX;
            modLastY = event.clientY;
            modHasPointer = true;
            ensureModShield();
            refreshModifierTarget(true);
          }
        } else if (modActive && !modifierHeld) {
          clearModifierState();
        }
      }
    }
    if (modActive && !drag && !resize && !cornerResize) return;
    if (drag && event.pointerId === drag.pointerId) {
      const state = drag;
      state.lastClientX = event.clientX;
      state.lastClientY = event.clientY;
      state.hoist = event.shiftKey;
      const dx = event.clientX - state.startClientX;
      const dy = event.clientY - state.startClientY;
      if (!state.started) {
        if (state.mode === "mouse") {
          if (Math.hypot(dx, dy) < threshold) return;
          if (!state.dragEnabled) {
            state.mode = "ignore";
            return;
          }
          beginNodeDrag(state);
        } else if (state.mode === "pending") {
          if (Math.hypot(dx, dy) < 6) return;
          if (state.longPressTimer !== null) {
            win.clearTimeout(state.longPressTimer);
            state.longPressTimer = null;
          }
          suppressNextClick();
          const axisAligned =
            state.scrollAxis === "y" ? Math.abs(dy) > Math.abs(dx) : Math.abs(dx) > Math.abs(dy);
          if (axisAligned && state.scrollEl) {
            state.mode = "scroll";
            if (state.scrollAxis === "y") {
              state.scrollEl.scrollTop = state.startScroll - dy;
            } else {
              state.scrollEl.scrollLeft = state.startScroll - dx;
            }
            event.preventDefault();
          } else {
            state.mode = "ignore";
          }
          return;
        }
      }
      if (state.mode === "scroll") {
        if (state.scrollEl) {
          if (state.scrollAxis === "y") state.scrollEl.scrollTop = state.startScroll - dy;
          else state.scrollEl.scrollLeft = state.startScroll - dx;
        }
        event.preventDefault();
        return;
      }
      if (state.mode === "drag" && state.started) {
        if (Math.hypot(dx, dy) >= threshold) state.movedAfterDragStart = true;
        event.preventDefault();
        scheduleFrame();
        return;
      }
      return;
    }
    if (cornerResize && event.pointerId === cornerResize.pointerId) {
      const state = cornerResize;
      state.lastClientX = event.clientX;
      state.lastClientY = event.clientY;
      if (!state.moved) {
        const distance = Math.hypot(
          event.clientX - state.startClientX,
          event.clientY - state.startClientY,
        );
        if (distance < threshold) return;
        state.moved = true;
        host.setResizing(true);
      }
      event.preventDefault();
      scheduleFrame();
      return;
    }
    if (resize && event.pointerId === resize.pointerId) {
      onResizePointerMove(event);
      return;
    }
    updateCornerCursor(event);
  };

  // --- unified node drag: pane header / strip chip / pipe label -----------

  function createNodeDragState(input: {
    pointerId: number;
    pointerType: string;
    source: DragSource;
    nodeId: NodeId;
    isPipe: boolean;
    sourcePipeId: NodeId;
    grabEl: HTMLElement;
    label: string;
    startClientX: number;
    startClientY: number;
    mode: DragMode;
    dragEnabled: boolean;
    scrollEl: HTMLElement | null;
    scrollAxis: "x" | "y";
    startScroll: number;
  }): NodeDragState {
    const state: NodeDragState = {
      ...input,
      lastClientX: input.startClientX,
      lastClientY: input.startClientY,
      started: false,
      startedAt: performance.now(),
      longPressTimer: null,
      longPressDragStarted: false,
      movedAfterDragStart: false,
      preview: null,
      dropLine: null,
      dropLineParent: null,
      indicator: null,
      indicatorParent: null,
      highlighted: null,
      hint: null,
      popoutHint: null,
      target: null,
      hoist: false,
    };
    drag = state;
    if (state.mode === "pending") {
      state.longPressTimer = win.setTimeout(() => {
        if (drag !== state || state.started || state.mode !== "pending") return;
        state.longPressTimer = null;
        if (!state.dragEnabled) {
          state.mode = "ignore";
          return;
        }
        state.longPressDragStarted = true;
        beginNodeDrag(state);
      }, longPressMsFor("chip", state.sourcePipeId));
    }
    return state;
  }

  function beginNodeDrag(state: NodeDragState): void {
    if (drag !== state || state.started) return;
    if (state.source !== "mod" && modActive) clearModifierState();
    state.started = true;
    state.mode = "drag";
    if (state.source !== "pane") suppressNextClick();
    capturePointer(state.grabEl, state.pointerId);
    state.grabEl.classList.add("is-drag-source");
    state.preview = createPointerDragPreview(
      createDragPreviewScene({
        doc,
        host,
        source: state,
        grabEl: state.grabEl,
        mode: dragPreview,
        pointerX: state.lastClientX,
        pointerY: state.lastClientY,
      }),
      t,
    );
    host.setDragging(true);
    updateDrag();
  }

  const pointerHitTest: DragHitTest = (clientX, clientY) => {
    const under = doc.elementFromPoint(clientX, clientY);
    if (under instanceof Element && under.closest(".nl-mod-shield")) {
      const stack =
        typeof doc.elementsFromPoint === "function"
          ? doc.elementsFromPoint(clientX, clientY)
          : [];
      for (const raw of stack) {
        if (!(raw instanceof Element)) continue;
        if (raw.closest(".nl-mod-shield")) continue;
        return raw;
      }
      return null;
    }
    return under;
  };

  function updateDrag(): void {
    const state = drag;
    if (!state?.started) return;
    state.preview?.position(state.lastClientX, state.lastClientY);
    dragCore.update(state, state.lastClientX, state.lastClientY, pointerHitTest);
  }

  function finishDrag(commit: boolean): void {
    const state = drag;
    if (!state) {
      if (modSuspended) resumeModifierAfterGesture();
      return;
    }
    drag = null;
    if (state.longPressTimer !== null) {
      win.clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
    scheduler.cancel();
    frameQueued = false;
    dragCore.clearFeedback(state);
    releasePointerCaptureSafe(state.grabEl, state.pointerId);
    state.preview?.destroy();
    state.preview = null;
    state.grabEl.classList.remove("is-drag-source");
    host.setDragging(false);
    if (state.started) {
      if (state.source !== "pane") suppressNextClick();
      if (commit && state.target) dragCore.commit(state, state.target);
    }
    if (state.source === "mod") suppressNextClick();
    if (state.source === "mod" || modSuspended) resumeModifierAfterGesture();
  }

  // --- resize -------------------------------------------------------------

  function beginResize(event: PointerEvent, splitter: HTMLElement): void {
    const nodeId = splitter.dataset.nodeId;
    if (!nodeId) return;
    if (modActive) clearModifierState();
    const geometry = host.getGeometry();
    const box = geometry.byId.get(nodeId);
    if (!box?.parentId) return;
    const parentBox = geometry.byId.get(box.parentId);
    if (!parentBox || parentBox.kind !== "pipe") return;
    const crossField = splitter.dataset.resizeField === "crossSize";
    const crossAxis: "x" | "y" = parentBox.flowAxis === "x" ? "y" : "x";
    const axis: "x" | "y" = crossField
      ? crossAxis
      : splitter.dataset.axis === "y"
        ? "y"
        : "x";
    const index = parentBox.childIds.indexOf(nodeId);
    const trailing = crossField || splitter.dataset.trailing === "true";
    const nextId = !trailing && index >= 0 ? parentBox.childIds[index + 1] : undefined;
    const nextBox = nextId ? geometry.byId.get(nextId) : undefined;
    if (!trailing && !nextBox) return;
    const startExtent = axis === "x" ? box.width : box.height;
    const nextStartExtent = nextBox ? (axis === "x" ? nextBox.width : nextBox.height) : 0;
    const docNow = host.getDoc();
    const mode = trailing
      ? "push"
      : (parentBox.resizeMode ?? resolveResizeMode(docNow, parentBox.id));
    event.preventDefault();
    event.stopPropagation();
    const state: ResizeState = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      nodeId,
      nextNodeId: nextBox?.id ?? null,
      parentPipeId: parentBox.id,
      axis,
      field: crossField ? "crossSize" : "size",
      mode,
      grabEl: splitter,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startExtent,
      nextStartExtent,
      size: startExtent,
      nextSize: nextStartExtent,
      moved: false,
      startedAt: performance.now(),
      scroller: host.getScrollElement(parentBox.id),
      lastClientX: event.clientX,
      lastClientY: event.clientY,
    };
    resize = state;
    applyEdgeHighlight();
    try {
      splitter.setPointerCapture(event.pointerId);
    } catch {
      // best effort
    }
  }

  function onResizePointerMove(event: PointerEvent): void {
    const state = resize;
    if (!state) return;
    state.lastClientX = event.clientX;
    state.lastClientY = event.clientY;
    const distance = Math.hypot(
      event.clientX - state.startClientX,
      event.clientY - state.startClientY,
    );
    if (!state.moved) {
      if (distance < 2) return;
      if (distance < threshold) return;
      state.moved = true;
      
      state.grabEl.classList.add("is-resizing");
      host.setResizing(true);
    }
    event.preventDefault();
    scheduleFrame();
  }

  function updateResize(): void {
    if (!resize || !resize.moved) return;
    const delta =
      resize.axis === "x" ? resize.lastClientX - resize.startClientX : resize.lastClientY - resize.startClientY;
    const docNow = host.getDoc();
    const node = docNow.nodes[resize.nodeId];
    if (!node) return;
    if (resize.field === "crossSize") {
      const geometry = host.getGeometry();
      const parentBox = geometry.byId.get(resize.parentPipeId);
      const parentCross = parentBox
        ? resize.axis === "x"
          ? parentBox.inner.width
          : parentBox.inner.height
        : Number.POSITIVE_INFINITY;
      const limits = nodeSizeLimits(node, resize.axis, host.getBounds());
      const desired = Math.round(resize.startExtent + delta);
      const size = Math.max(
        limits.min,
        Math.min(Math.min(limits.max, parentCross), desired),
      );
      resize.size = size;
      host.previewSizes([{ nodeId: resize.nodeId, crossSize: size }]);
      if (resize.scroller) autoScrollInto([resize.scroller]);
      return;
    }
    if (resize.mode === "split" && resize.nextNodeId) {
      const nextNode = docNow.nodes[resize.nextNodeId];
      if (!nextNode) return;
      const bounds = host.getBounds();
      const limitsA = nodeSizeLimits(node, resize.axis, bounds);
      const limitsB = nodeSizeLimits(nextNode, resize.axis, bounds);
      const total = resize.startExtent + resize.nextStartExtent;
      const desired = Math.round(resize.startExtent + delta);
      const lo = Math.max(limitsA.min, total - limitsB.max);
      const hi = Math.min(limitsA.max, total - limitsB.min);
      let first = hi >= lo ? Math.min(hi, Math.max(lo, desired)) : clampNodeSize(node, resize.axis, desired, bounds);
      first = clampNodeSize(node, resize.axis, first, bounds);
      let second = total - first;
      second = clampNodeSize(nextNode, resize.axis, second, bounds);
      resize.size = first;
      resize.nextSize = second;
      host.previewSizes([
        { nodeId: resize.nodeId, size: first },
        { nodeId: resize.nextNodeId, size: second },
      ]);
    } else {
      // Pixel-snapped so committed sizes stay integers.
      const bounds = host.getBounds();
      const size = clampNodeSize(node, resize.axis, Math.round(resize.startExtent + delta), bounds);
      resize.size = size;
      host.previewSizes([{ nodeId: resize.nodeId, size }]);
    }
    if (resize.scroller) autoScrollInto([resize.scroller]);
  }

  function finishResize(commit: boolean): void {
    if (!resize) return;
    const state = resize;
    resize = null;
    scheduler.cancel();
    frameQueued = false;
    stopAutoScroll();
    try {
      if (state.grabEl.hasPointerCapture(state.pointerId)) state.grabEl.releasePointerCapture(state.pointerId);
    } catch {
      // already released
    }
    state.grabEl.classList.remove("is-resizing");
    host.previewSizes(null);
    host.setResizing(false);
    const finishHighlight = (): void => {
      if (state.pointerType === "touch") {
        hoveredEdge = null;
      } else {
        const under = doc.elementFromPoint(state.lastClientX, state.lastClientY);
        hoveredEdge =
          under instanceof Element ? under.closest<HTMLElement>(".nl-splitter") : null;
      }
      applyEdgeHighlight();
    };
    if (!commit) {
      finishHighlight();
      return;
    }
    if (state.moved) {
      if (state.field === "crossSize") {
        host.emit({
          type: "resize-nodes",
          sizes: [{ nodeId: state.nodeId, crossSize: Math.round(state.size) }],
        });
      } else if (state.mode === "split" && state.nextNodeId) {
        host.emit({
          type: "resize-pair",
          firstId: state.nodeId,
          firstSize: state.size,
          secondId: state.nextNodeId,
          secondSize: state.nextSize,
        });
      } else {
        host.emit({ type: "resize-node", nodeId: state.nodeId, size: state.size });
      }
      finishHighlight();
      return;
    }
    // Long-press without moving (released after the hold threshold) toggles
    // push ↔ split directly on the owning pipe. No prior click/activation
    // is needed; trailing edges are push-only and do not toggle.
    if (
      isLongPressRelease(state.startedAt, longPressMsFor("splitter")) &&
      state.nextNodeId !== null
    ) {
      const current = host.getDoc();
      host.emit({
        type: "set-resize-mode",
        mode: resolveResizeMode(current, state.parentPipeId) === "split" ? "push" : "split",
        pipeId: state.parentPipeId,
      });
      finishHighlight();
    }
  }

  // --- pointer lifecycle --------------------------------------------------

  const onPointerUp = (event: PointerEvent): void => {
    if (modActive) {
      modLastX = event.clientX;
      modLastY = event.clientY;
      modHasPointer = true;
    }
    if (windowResize && event.pointerId === windowResize.pointerId) {
      finishWindowResize(true);
      notePointerUpForDoubleClick(event, true);
      return;
    }
    if (windowDrag && event.pointerId === windowDrag.pointerId) {
      finishWindowDrag(true);
      notePointerUpForDoubleClick(event, true);
      return;
    }
    if (elementsMove && event.pointerId === elementsMove.pointerId) {
      finishElementsMove(true);
      notePointerUpForDoubleClick(event, true);
      return;
    }
    if (canvasPan && event.pointerId === canvasPan.pointerId) {
      finishCanvasPan();
      notePointerUpForDoubleClick(event, true);
      return;
    }
    if (modResize && event.pointerId === modResize.pointerId) {
      finishModResize(true);
      notePointerUpForDoubleClick(event, true);
      return;
    }
    const activeDrag = drag && event.pointerId === drag.pointerId ? drag : null;
    const activeResize = resize && event.pointerId === resize.pointerId ? resize : null;
    const activeCorner =
      cornerResize && event.pointerId === cornerResize.pointerId ? cornerResize : null;
    const activeSwipe = stripSwipe && event.pointerId === stripSwipe.pointerId ? stripSwipe : null;
    const longPressToggle = Boolean(
      activeResize &&
        !activeResize.moved &&
        activeResize.nextNodeId !== null &&
        isLongPressRelease(
          activeResize.startedAt,
          longPressMsFor("splitter", activeResize.parentPipeId),
        ),
    );
    // Long-press a pipe chip / group header (or pipe label) without moving to
    // enter its settings panel. Works for mouse (no pre-drag) and touch/pen
    // after the long-press drag timer: moving after the timer still drags.
    const pipeLongPress = Boolean(
      activeDrag &&
        activeDrag.isPipe &&
        !activeDrag.movedAfterDragStart &&
        (!activeDrag.started || activeDrag.longPressDragStarted) &&
        isLongPressRelease(
          activeDrag.startedAt,
          longPressMsFor("chip", activeDrag.sourcePipeId),
        ),
    );
    const wasGesture = Boolean(
      pipeLongPress ||
        activeDrag?.started ||
        activeDrag?.mode === "scroll" ||
        activeResize?.moved ||
        activeCorner?.moved ||
        activeSwipe?.moved ||
        longPressToggle,
    );
    if (pipeLongPress && activeDrag) {
      const pipeId = activeDrag.nodeId;
      finishDrag(false);
      suppressNextClick();
      host.setPipeSettings(pipeId);
      notePointerUpForDoubleClick(event, true);
      return;
    }
    if (activeDrag) finishDrag(true);
    else if (activeCorner) finishCornerResize(true);
    else if (activeSwipe) stripSwipe = null;
    else if (activeResize) finishResize(true);
    notePointerUpForDoubleClick(event, wasGesture);
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (windowResize && event.pointerId === windowResize.pointerId) finishWindowResize(false);
    if (windowDrag && event.pointerId === windowDrag.pointerId) finishWindowDrag(false);
    if (elementsMove && event.pointerId === elementsMove.pointerId) finishElementsMove(false);
    if (canvasPan && event.pointerId === canvasPan.pointerId) finishCanvasPan();
    if (modResize && event.pointerId === modResize.pointerId) finishModResize(false);
    if (drag && event.pointerId === drag.pointerId) finishDrag(false);
    if (stripSwipe && event.pointerId === stripSwipe.pointerId) stripSwipe = null;
    if (cornerResize && event.pointerId === cornerResize.pointerId) finishCornerResize(false);
    if (resize && event.pointerId === resize.pointerId) finishResize(false);
  };

  const onLostCapture = (event: PointerEvent): void => {
    // Touch pointers get an implicit capture on the element under the finger
    // (e.g. the pane header). When the gesture starts we move capture to the
    // grab element; that releases the old implicit capture and fires a
    // `lostpointercapture` on the header — ignore that, it is not a cancel.
    if (windowResize && event.pointerId === windowResize.pointerId && event.target === windowResize.grabEl) {
      finishWindowResize(false);
    } else if (windowDrag && event.pointerId === windowDrag.pointerId && event.target === windowDrag.grabEl) {
      finishWindowDrag(false);
    } else if (elementsMove && event.pointerId === elementsMove.pointerId && event.target === elementsMove.grabEl) {
      finishElementsMove(false);
    } else if (canvasPan && event.pointerId === canvasPan.pointerId && event.target === canvasPan.grabEl) {
      finishCanvasPan();
    } else if (modResize && event.pointerId === modResize.pointerId && event.target === modResize.grabEl) {
      finishModResize(false);
    } else if (drag && event.pointerId === drag.pointerId && event.target === drag.grabEl) {
      finishDrag(false);
    } else if (resize && event.pointerId === resize.pointerId && event.target === resize.grabEl) {
      finishResize(false);
    } else if (
      cornerResize &&
      event.pointerId === cornerResize.pointerId &&
      event.target === cornerResize.grabEl
    ) {
      finishCornerResize(false);
    }
  };

  // --- clicks (label, chip, + button) -------------------------------------

  const onClick = (event: MouseEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const label = target.closest<HTMLElement>(".nl-pipe-strip-label");
    if (label) {
      event.preventDefault();
      const pipeId = label.dataset.pipeId;
      if (pipeId) host.pipeLabelClick(pipeId);
      return;
    }
    const groupToggle = target.closest<HTMLElement>("[data-single-tab-group]");
    if (groupToggle?.dataset.singleTabGroup) {
      event.preventDefault();
      host.toggleTabGroup(groupToggle.dataset.singleTabGroup);
      return;
    }
    const tab = target.closest<HTMLElement>(CHIPS);
    if (tab) {
      if (target !== tab) {
        const nested = target.closest(
          "input, textarea, select, button, a[href], [contenteditable='true'], [data-no-drag]",
        );
        if (nested && nested !== tab) return;
      }
      const childId = tab.dataset.childId;
      const pipeId = tab.dataset.pipeId;
      if (!childId || !pipeId) return;
      const docNow = host.getDoc();
      const layer = activeLayer(docNow);
      if (!layer) return;
      const paneId = focusTargetInSubtree(docNow, layer, childId);
      if (!paneId) return;
      host.activate(paneId, { by: "strip", camera: "nearest", closeSettings: true });
      return;
    }
    const add = target.closest<HTMLElement>(".nl-pipe-strip-add");
    if (!add) return;
    const pipeId = add.dataset.pipeId;
    if (pipeId) host.addPaneToPipe(pipeId);
  };

  // --- wheel: strip tabs + background flow-axis scroll --------------------

  function canInnerScroll(el: Element, dx: number, dy: number): boolean {
    if (!(el instanceof HTMLElement)) return false;
    const wheelAxis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    const delta = wheelAxis === "x" ? dx : dy;
    if (delta === 0) return false;
    const style = getComputedStyle(el);
    const overflow = wheelAxis === "x" ? style.overflowX : style.overflowY;
    if (overflow !== "auto" && overflow !== "scroll") return false;
    if (wheelAxis === "x") {
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 1) return false;
      return delta < 0 ? el.scrollLeft > 0.5 : el.scrollLeft < max - 0.5;
    }
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 1) return false;
    return delta < 0 ? el.scrollTop > 0.5 : el.scrollTop < max - 0.5;
  }

  /**
   * Wheel over non-interactive background (gaps, padding, blank pane canvas)
   * scrolls the nearest scrollable pipe along its own flowAxis, even when the
   * wheel delta is orthogonal to it. Native scrolling stays untouched when it
   * already matches the pipe axis or an inner element can consume the wheel.
   */
  function scrollFlowAxisFromBackground(event: WheelEvent, target: Element): void {
    if (event.defaultPrevented) return;
    if (
      target.closest(
        "input, textarea, select, button, a[href], [contenteditable], [data-no-drag], iframe, .layers-panel, .nl-pipe-settings, .nl-pipe-strip, .nl-shell-editor, .cm-editor, .cm-tooltip",
      )
    ) {
      return;
    }
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(1, host.root.clientHeight) : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    if (dx === 0 && dy === 0) return;
    const wheelAxis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    const delta = wheelAxis === "x" ? dx : dy;
    if (delta === 0) return;

    // If an interactive/content descendant can scroll itself in this
    // direction, leave the wheel to native scrolling / scroll chaining.
    for (let el: Element | null = target; el && el !== host.root; el = el.parentElement) {
      if (el.classList.contains("nl-pipe-body")) break;
      if (canInnerScroll(el, dx, dy)) return;
    }

    let pipeEl = target.closest<HTMLElement>(".nl-pipe");
    if (!pipeEl || !host.root.contains(pipeEl)) {
      // Layer padding / bare layer background: fall back to the active root.
      const layer = activeLayer(host.getDoc());
      const rootEl = layer ? host.getNodeElement(layer.rootId) : null;
      pipeEl =
        rootEl?.closest<HTMLElement>(".nl-pipe") ??
        host.root.querySelector<HTMLElement>(".nl-layer.is-active .nl-pipe.is-root");
    }
    while (pipeEl && host.root.contains(pipeEl)) {
      const id = pipeEl.dataset.nodeId;
      const box = id ? host.getGeometry().byId.get(id) : undefined;
      const axis: "x" | "y" = box?.flowAxis ?? (pipeEl.dataset.flow === "y" ? "y" : "x");
      const scroller = id ? host.getScrollElement(id) : null;
      if (scroller) {
        const max =
          axis === "x"
            ? scroller.scrollWidth - scroller.clientWidth
            : scroller.scrollHeight - scroller.clientHeight;
        if (max > 1) {
          const current = axis === "x" ? scroller.scrollLeft : scroller.scrollTop;
          const next = Math.max(0, Math.min(max, current + delta));
          if (Math.abs(next - current) >= 0.5) {
            // Same-axis wheel inside the scroller is native browser behavior;
            // only take over orthogonal wheel or background outside a scroller.
            if (!(wheelAxis === axis && scroller.contains(target))) {
              if (axis === "x") scroller.scrollLeft = next;
              else scroller.scrollTop = next;
              event.preventDefault();
            }
            return;
          }
        }
      }
      pipeEl = pipeEl.parentElement?.closest<HTMLElement>(".nl-pipe") ?? null;
    }
  }

  const onWheel = (event: WheelEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    if (target.closest(".layers-panel")) return;
    if (inputExclusive) return;
    if (modActive && modifierKey && !modifierPressed(event) && !modifierHeld) {
      clearModifierState();
    }
    if (
      modifierKey &&
      (modifierPressed(event) || (modActive && modifierHeld)) &&
      resolveInputPriority(host.getDoc(), pipeScopeForTarget(target)).gestures[0] === "layout" &&
      canModifierActivate(target)
    ) {
      modifierHeld = true;
      if (!modActive) {
        activateModifier(event.clientX, event.clientY, target);
      } else {
        modLastX = event.clientX;
        modLastY = event.clientY;
        modHasPointer = true;
        ensureModShield();
      }
      handleModifierWheel(event);
      return;
    }
    if (event.ctrlKey) return; // pinch-zoom, not strip scroll
    if (gesturesYieldToPane(target, host.getDoc())) return;
    const label = target.closest<HTMLElement>(".nl-pipe-strip-label");
    if (label) {
      const pipeId = label.dataset.pipeId;
      if (!pipeId) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      if (cyclePipeTab(pipeId, delta > 0 ? 1 : -1)) event.preventDefault();
      return;
    }
    const tabs = target.closest<HTMLElement>(".nl-pipe-strip-tabs");
    if (tabs) {
      const vertical = stripScrollAxis(tabs) === "y";
      if (vertical) {
        if (tabs.scrollHeight <= tabs.clientHeight + 1) return;
        const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
        if (delta === 0) return;
        tabs.scrollTop += delta;
        event.preventDefault();
        return;
      }
      if (tabs.scrollWidth <= tabs.clientWidth + 1) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      tabs.scrollLeft += delta;
      event.preventDefault();
      return;
    }
    // Settings body scrolling stays native (pipe-body[data-flow="y"]).
    if (target.closest(".nl-pipe-settings")) return;
    scrollFlowAxisFromBackground(event, target);
  };

  // --- keyboard -----------------------------------------------------------

  function handleSplitterKeyboard(event: KeyboardEvent): boolean {
    const target = event.target;
    if (!(target instanceof Element)) return false;
    const splitter = target.closest<HTMLElement>(".nl-splitter");
    if (!splitter || event.altKey || event.ctrlKey || event.metaKey) return false;
    const axis = splitter.dataset.axis === "y" ? "y" : "x";
    const keys = axis === "y" ? ["ArrowUp", "ArrowDown", "Home", "End"] : ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key)) return false;
    const nodeId = splitter.dataset.nodeId;
    if (!nodeId) return false;
    const docNow = host.getDoc();
    const node = docNow.nodes[nodeId];
    const pos = findNodePosition(docNow, nodeId);
    if (!node || !pos) return false;
    const parent = docNow.nodes[pos.parentId];
    if (!parent || parent.kind !== "pipe") return false;
    const box = host.getGeometry().byId.get(nodeId);
    if (!box) return false;
    const bounds = host.getBounds();
    const current = axis === "x" ? box.width : box.height;
    const step = Math.max(1, config.resizeStep ?? 16);
    if (splitter.dataset.resizeField === "crossSize") {
      const parentBox = host.getGeometry().byId.get(pos.parentId);
      const parentCross = parentBox
        ? axis === "x"
          ? parentBox.inner.width
          : parentBox.inner.height
        : Number.POSITIVE_INFINITY;
      const limits = nodeSizeLimits(node, axis, bounds);
      const max = Math.min(limits.max, parentCross);
      const deltaKeys =
        axis === "y"
          ? { plus: "ArrowDown", minus: "ArrowUp" }
          : { plus: "ArrowRight", minus: "ArrowLeft" };
      const delta =
        event.key === deltaKeys.plus ? step : event.key === deltaKeys.minus ? -step : 0;
      let desired =
        event.key === "Home"
          ? limits.min
          : event.key === "End"
            ? max
            : Math.round(current) + delta;
      desired = Math.round(Math.max(limits.min, Math.min(max, desired)));
      event.preventDefault();
      host.emit({
        type: "resize-nodes",
        sizes: [{ nodeId, crossSize: desired }],
      });
      return true;
    }
    const limitsA = nodeSizeLimits(node, axis, bounds);
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? step
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -step
          : 0;
    let desired =
      event.key === "Home" ? limitsA.min : event.key === "End" ? limitsA.max : current + delta;
    const nextId =
      splitter.dataset.resizeMode === "split" && splitter.dataset.trailing !== "true"
        ? parent.children[pos.index + 1]
        : undefined;
    const nextNode = nextId ? docNow.nodes[nextId] : undefined;
    event.preventDefault();
    if (nextNode) {
      const nextBox = host.getGeometry().byId.get(nextId!);
      const limitsB = nodeSizeLimits(nextNode, axis, bounds);
      const nextCurrent = nextBox ? (axis === "x" ? nextBox.width : nextBox.height) : 0;
      const total = current + nextCurrent;
      const lo = Math.max(limitsA.min, total - limitsB.max);
      const hi = Math.min(limitsA.max, total - limitsB.min);
      desired = Math.round(hi >= lo ? Math.min(hi, Math.max(lo, desired)) : desired);
      const second = Math.round(
        Math.max(limitsB.min, Math.min(limitsB.max, total - desired)),
      );
      host.emit({
        type: "resize-pair",
        firstId: nodeId,
        firstSize: desired,
        secondId: nextNode.id,
        secondSize: second,
      });
      return true;
    }
    desired = Math.round(Math.max(limitsA.min, Math.min(limitsA.max, desired)));
    host.emit({ type: "resize-node", nodeId, size: desired });
    return true;
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        host.root.querySelector(".nl-pipe-settings")
      ) {
        host.setPipeSettings(null);
        event.preventDefault();
      }
      return;
    }
    if (presentation === "document") return;
    if (event.target instanceof Element && event.target.closest(".layers-panel")) return;
    if (event.key === "Escape") {
      if (nativeBackend?.cancel()) {
        event.preventDefault();
        return;
      }
      if (canvasPan || elementsMove || modResize || windowResize || windowDrag) {
        finishCanvasPan();
        finishElementsMove(false);
        finishModResize(false);
        finishWindowResize(false);
        finishWindowDrag(false);
        event.preventDefault();
        return;
      }
      if (drag?.started || resize || drag || cornerResize) {
        finishDrag(false);
        finishResize(false);
        finishCornerResize(false);
        event.preventDefault();
        return;
      }
      if (host.exitFill()) {
        event.preventDefault();
        return;
      }
      if (host.root.querySelector(".nl-pipe-settings")) {
        host.setPipeSettings(null);
        event.preventDefault();
        return;
      }
      if (host.collapseExpanded()) {
        event.preventDefault();
      }
      return;
    }
    if (
      !isInteractiveTarget(event.target) &&
      matchesShortcutCombo(
        event,
        config.exclusiveShortcut === undefined
          ? "Control+Shift+Enter"
          : config.exclusiveShortcut,
      )
    ) {
      event.preventDefault();
      event.stopPropagation();
      toggleInputExclusive();
      return;
    }
    if (inputExclusive) return;
    if (!keyboardEnabled) return;
    if (!event.altKey && !event.ctrlKey && !event.metaKey) {
      if (handleSplitterKeyboard(event)) return;
    }
    if (isInteractiveTarget(event.target)) return;
    if (
      resolveInputPriority(host.getDoc(), pipeScopeForTarget(event.target)).shortcuts[0] !== "layout"
    ) {
      return;
    }
    const layoutModifier = config.keymapModifier ?? NIRI_MODIFIER;
    const hasLayoutModifier =
      layoutModifier === "Alt"
        ? event.altKey
        : layoutModifier === "Control"
          ? event.ctrlKey
          : event.metaKey;
    if (!hasLayoutModifier) return;
    if ((layoutModifier === "Alt" || layoutModifier === "Control") && event.metaKey) return;
    const docNow = host.getDoc();
    const geometry = host.getGeometry();
    const active = activeLayer(docNow)?.activePaneId ?? null;
    const resolved = resolveLayoutKey(event, { modifier: layoutModifier });
    if (!resolved) return;

    if (resolved.kind === "resize") {
      if (!active) return;
      const base = config.resizeStep ?? 40;
      const delta = (resolved.grow ? 1 : -1) * base * resolved.factor;
      const plan = planLayoutAction(docNow, geometry, { type: "resize", delta });
      if (plan.commands.length === 0) return;
      event.preventDefault();
      for (const command of plan.commands) host.emit(command);
      return;
    }

    // Alt ≈ niri Mod (Super on Wayland). Claim the combination even when no
    // neighbour/active pane exists, otherwise Alt+Left/Right navigates back.
    event.preventDefault();
    if (resolved.kind === "inert" || !active) return;
    const action: LayoutAction =
      resolved.kind === "focus"
        ? { type: "focus", direction: resolved.direction }
        : resolved.kind === "move-pane"
          ? { type: "move-pane", direction: resolved.direction }
          : { type: "move-pipe", direction: resolved.direction };
    const plan = planLayoutAction(docNow, geometry, action);
    if (resolved.kind === "focus") {
      if (plan.focusPaneId) {
        host.activate(plan.focusPaneId, { by: "keyboard", camera: "nearest" });
      }
      return;
    }
    for (const command of plan.commands) host.emit(command);
  };

  const onFocusIn = (event: FocusEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const paneEl = target.closest<HTMLElement>(".nl-pane");
    const paneId = paneEl?.dataset.nodeId;
    if (!paneId) return;
    const docNow = host.getDoc();
    if (docNow.nodes[paneId]?.kind !== "pane") return;
    const layer = activeLayer(docNow);
    if (layer?.activePaneId === paneId) return;
    host.activate(paneId, { by: "focus", camera: "none", focusDom: false });
  };

  // --- double-click fill -------------------------------------------------

  function doubleClickRegionKey(target: Element): string | null {
    if (target.closest(".nl-pipe-settings")) return null;
    const splitter = target.closest<HTMLElement>(".nl-splitter");
    if (splitter?.dataset.nodeId) return `splitter:${splitter.dataset.nodeId}`;
    const label = target.closest<HTMLElement>(".nl-pipe-strip-label");
    if (label?.dataset.pipeId) return `label:${label.dataset.pipeId}`;
    if (target.closest("[data-single-tab-group]")) return null;
    const chip = target.closest<HTMLElement>(CHIPS);
    if (chip?.dataset.childId) return `chip:${chip.dataset.childId}`;
    const header = target.closest<HTMLElement>(".nl-pane-header");
    if (header) {
      if (isInteractiveTarget(target)) return null;
      const paneEl = target.closest<HTMLElement>(".nl-pane");
      const paneId = paneEl?.dataset.nodeId ?? paneEl?.dataset.paneId;
      if (paneId) return `pane:${paneId}`;
    }
    return null;
  }

  function notePointerUpForDoubleClick(event: PointerEvent, wasGesture: boolean): void {
    const target = event.target;
    if (!(target instanceof Element)) {
      layoutDoubleClick.reset();
      return;
    }
    if (wasGesture || event.button !== 0) {
      layoutDoubleClick.reset();
      return;
    }
    const key = doubleClickRegionKey(target);
    if (!key) {
      layoutDoubleClick.reset();
      return;
    }
    doubleClickPipeId = pipeScopeForTarget(target);
    if (layoutDoubleClick.note(key, event)) {
      // Let the second click's own click handler run first (matching native
      // dblclick ordering: click, click, dblclick) before applying the double
      // click action.
      const targetEvent = event;
      win.setTimeout(() => {
        onDoubleClick(targetEvent);
      }, 0);
    }
  }

  const onDoubleClick = (event: Event): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const splitter = target.closest<HTMLElement>(".nl-splitter");
    if (splitter) {
      event.preventDefault();
      if (splitter.dataset.resizeField === "crossSize") return;
      const nodeId = splitter.dataset.nodeId;
      if (!nodeId) return;
      const docNow = host.getDoc();
      const node = docNow.nodes[nodeId];
      const pos = findNodePosition(docNow, nodeId);
      if (!node || !pos) return;
      const parent = docNow.nodes[pos.parentId];
      const geometry = host.getGeometry();
      const parentBox = geometry.byId.get(pos.parentId);
      if (!parent || parent.kind !== "pipe" || !parentBox) return;
      const axis = parent.flowAxis;
      const innerExtent = axis === "x" ? parentBox.inner.width : parentBox.inner.height;
      const container = {
        width: parentBox.inner.width,
        height: parentBox.inner.height,
      };
      const cap = resolveMaxLengthPx(
        resolvePipeTraits(docNow, parent.id).maxLength,
        innerExtent,
        geometry.options,
        container,
      );
      // maxLength null (unlimited) falls back to 100% of the parent's visible content length.
      const targetSize = Math.round(
        Number.isFinite(cap) && cap > 0 ? cap : Math.max(1, innerExtent),
      );
      // Cycle 100% ↔ fit-content starting with 100% from any default/fixed/
      // fit/fill state: already at the numeric cap → fit-content, otherwise
      // first materialize the cap (default/implicit fit included).
      const atCap =
        typeof node.size === "number" && Math.abs(node.size - targetSize) <= 1;
      host.emit({ type: "set-node-size", nodeId, size: atCap ? "fit" : targetSize });
      return;
    }
    const label = target.closest<HTMLElement>(".nl-pipe-strip-label");
    if (label?.dataset.pipeId) {
      event.preventDefault();
      host.activateDefaultFill(label.dataset.pipeId);
      return;
    }
    const chip = target.closest<HTMLElement>(CHIPS);
    if (chip?.dataset.childId) {
      event.preventDefault();
      host.activateDefaultFill(chip.dataset.childId);
      return;
    }
    const header = target.closest<HTMLElement>(".nl-pane-header");
    if (header) {
      // Title-slot controls (address input, shell buttons, etc.) keep their
      // own double-click behavior; only title chrome triggers the fill action.
      if (isInteractiveTarget(target)) return;
      const paneEl = target.closest<HTMLElement>(".nl-pane");
      const paneId = paneEl?.dataset.nodeId ?? paneEl?.dataset.paneId;
      if (paneId) {
        event.preventDefault();
        host.activateDefaultFill(paneId);
      }
    }
  };

  // --- three-finger touch scroll ----------------------------------------

  function touchAverage(touches: TouchList): { x: number; y: number } {
    let x = 0;
    let y = 0;
    for (let index = 0; index < touches.length; index += 1) {
      const touch = touches[index]!;
      x += touch.clientX;
      y += touch.clientY;
    }
    return { x: x / touches.length, y: y / touches.length };
  }

  const onTouchStart = (event: TouchEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    if (!threeFingerScroll || inputExclusive) return;
    if (resolveInputPriority(host.getDoc()).gestures[0] !== "layout") return;
    if (event.touches.length !== 3) {
      if (event.touches.length > 3) threeFinger = null;
      return;
    }
    finishDrag(false);
    finishResize(false);
    stripSwipe = null;
    const docNow = host.getDoc();
    const layer = activeLayer(docNow);
    if (!layer) return;
    const scroller = host.getScrollElement(layer.rootId);
    if (!scroller) return;
    const rootBox = host.getGeometry().byId.get(layer.rootId);
    const average = touchAverage(event.touches);
    threeFinger = {
      lastX: average.x,
      lastY: average.y,
      scroller,
      axis: rootBox?.flowAxis === "y" ? "y" : "x",
    };
    event.preventDefault();
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    if (!threeFinger) return;
    if (event.touches.length !== 3) {
      if (event.touches.length < 3) threeFinger = null;
      return;
    }
    const average = touchAverage(event.touches);
    const dx = average.x - threeFinger.lastX;
    const dy = average.y - threeFinger.lastY;
    threeFinger.lastX = average.x;
    threeFinger.lastY = average.y;
    if (threeFinger.axis === "x") threeFinger.scroller.scrollLeft -= dx;
    else threeFinger.scroller.scrollTop -= dy;
    event.preventDefault();
  };

  const onTouchEnd = (event: TouchEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (threeFinger && event.touches.length < 3) threeFinger = null;
  };

  // --- wiring -------------------------------------------------------------

  const onModifierKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && (elementsMove || canvasPan || windowDrag || windowResize)) {
      finishElementsMove(false);
      finishCanvasPan();
      finishWindowDrag(false);
      finishWindowResize(false);
      event.preventDefault();
      return;
    }
    if (presentation === "document" || inputExclusive || !modifierKey) return;
    if (!isModifierKeyEvent(event)) return;
    if (!canModifierActivate(event.target)) return;
    const targetEl = event.target instanceof Element ? event.target : null;
    const activeEl = doc.activeElement;
    const focusInside = Boolean(
      (targetEl && host.root.contains(targetEl)) ||
        (activeEl instanceof Element && host.root.contains(activeEl)),
    );
    if (!focusInside) return;
    modifierHeld = true;
    event.preventDefault();
    if (!modActive) {
      if (lastPointerSeen) {
        modLastX = lastPointerX;
        modLastY = lastPointerY;
        modHasPointer = true;
      }
      activateModifier(
        lastPointerSeen ? lastPointerX : undefined,
        lastPointerSeen ? lastPointerY : undefined,
        event.target,
      );
    }
  };

  const onModifierKeyUp = (event: KeyboardEvent): void => {
    if (!modifierKey || !isModifierKeyEvent(event)) return;
    modifierHeld = false;
    finishModResize(false);
    clearModifierState();
  };

  const onContextMenu = (event: MouseEvent): void => {
    if (isEmbeddedSettingsSurface(event.target)) return;
    if (presentation === "document") return;
    if (!(modResize || (modActive && modTargetId) || suppressModContextMenu)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  nativeBackend = createNativeDragBackend({
    host,
    core: dragCore,
    t,
    ...(config.nativeDrag !== undefined ? { config: config.nativeDrag } : {}),
    dragSource,
    dragEnabled,
    getDragPreviewMode: () => dragPreview,
    isInputExclusive: () => inputExclusive,
    shouldYieldNativeDrag: () =>
      Boolean(drag?.started) ||
      drag?.source === "mod" ||
      lastPointerType === "touch" ||
      lastPointerType === "pen",
    isDocumentMode: () => presentation === "document",
    cancelPointerGesture: () => {
      finishDrag(false);
      stripSwipe = null;
    },
    suppressNextClick,
    announce,
  });
  if (dragBackend === "native") nativeBackend.attach();

  function setDragBackend(kind: DragBackendKind): void {
    const next = normalizeDragBackend(kind);
    if (next === dragBackend) return;
    finishModResize(false);
    finishElementsMove(false);
    finishCanvasPan();
    finishWindowResize(false);
    finishWindowDrag(false);
    modifierHeld = false;
    clearModifierState();
    finishDrag(false);
    finishResize(false);
    finishCornerResize(false);
    setCornerCursor(null);
    stripSwipe = null;
    threeFinger = null;
    hoveredEdge = null;
    applyEdgeHighlight();
    if (next === "pointer") nativeBackend?.detach();
    dragBackend = next;
    host.root.dataset.dragBackend = dragBackend;
    if (next === "native") {
      nativeBackend?.attach();
      nativeBackend?.syncAfterRender();
    }
  }

  function setModifierKey(key: LayoutModifier | null): void {
    finishModResize(false);
    modifierHeld = false;
    clearModifierState();
    modifierKey = normalizeModifierKey(key);
  }

  host.root.addEventListener("pointerdown", onPointerDown);
  host.root.addEventListener("pointerover", onPointerOver);
  host.root.addEventListener("pointerout", onPointerOut);
  // Move/up/cancel are watched on the window so a gesture that leaves the
  // layout root before crossing the drag threshold (e.g. quick chip/pane
  // drag to the toolbar) still starts and finishes instead of getting stuck.
  win.addEventListener("pointermove", onPointerMove);
  win.addEventListener("pointerup", onPointerUp);
  win.addEventListener("pointercancel", onPointerCancel);
  host.root.addEventListener("touchstart", onTouchStart, { passive: false });
  host.root.addEventListener("touchmove", onTouchMove, { passive: false });
  host.root.addEventListener("touchend", onTouchEnd);
  host.root.addEventListener("touchcancel", onTouchEnd);
  host.root.addEventListener("lostpointercapture", onLostCapture as EventListener);
  host.root.addEventListener("click", onClick);
  host.root.addEventListener("wheel", onWheel, { passive: false });
  host.root.addEventListener("keydown", onKeyDown);
  host.root.addEventListener("focusin", onFocusIn);
  host.root.addEventListener("contextmenu", onContextMenu, true);
  win.addEventListener("keydown", onModifierKeyDown, true);
  win.addEventListener("keyup", onModifierKeyUp, true);
  win.addEventListener("blur", onWindowBlur);

  function onWindowBlur(): void {
    modifierHeld = false;
    finishElementsMove(false);
    finishCanvasPan();
    finishModResize(false);
    finishWindowResize(false);
    finishWindowDrag(false);
    clearModifierState();
    finishDrag(false);
    finishResize(false);
    finishCornerResize(false);
    setCornerCursor(null);
    stripSwipe = null;
    hoveredEdge = null;
    applyEdgeHighlight();
  }

  return {
    get dragging() {
      return Boolean(drag?.started) || Boolean(nativeBackend?.dragging);
    },
    get resizing() {
      return resize !== null || cornerResize !== null || modResize !== null;
    },
    get inputExclusive() {
      return inputExclusive;
    },
    get presentation() {
      return presentation;
    },
    setPresentation,
    setInputExclusive,
    toggleInputExclusive,
    cancel() {
      const nativeHad = nativeBackend?.cancel() ?? false;
      const had =
        Boolean(
          drag ||
            resize ||
            cornerResize ||
            modResize ||
            canvasPan ||
            elementsMove ||
            windowResize ||
            windowDrag,
        ) || nativeHad;
      finishElementsMove(false);
      finishCanvasPan();
      finishModResize(false);
      finishWindowResize(false);
      finishWindowDrag(false);
      modifierHeld = false;
      clearModifierState();
      finishDrag(false);
      finishResize(false);
      finishCornerResize(false);
      stripSwipe = null;
      return had;
    },
    destroy() {
      nativeBackend?.detach();
      finishElementsMove(false);
      finishCanvasPan();
      finishModResize(false);
      finishWindowResize(false);
      finishWindowDrag(false);
      modifierHeld = false;
      clearModifierState();
      finishDrag(false);
      finishResize(false);
      finishCornerResize(false);
      setCornerCursor(null);
      stripSwipe = null;
      if (modContextMenuTimer !== null) {
        win.clearTimeout(modContextMenuTimer);
        modContextMenuTimer = null;
      }
      if (suppressTimer !== null) win.clearTimeout(suppressTimer);
      scheduler.cancel();
      clearEdgeHighlight();
      threeFinger = null;
      host.root.removeEventListener("pointerdown", onPointerDown);
      host.root.removeEventListener("pointerover", onPointerOver);
      host.root.removeEventListener("pointerout", onPointerOut);
      win.removeEventListener("pointermove", onPointerMove);
      win.removeEventListener("pointerup", onPointerUp);
      win.removeEventListener("pointercancel", onPointerCancel);
      host.root.removeEventListener("touchstart", onTouchStart);
      host.root.removeEventListener("touchmove", onTouchMove);
      host.root.removeEventListener("touchend", onTouchEnd);
      host.root.removeEventListener("touchcancel", onTouchEnd);
      host.root.removeEventListener("lostpointercapture", onLostCapture as EventListener);
      host.root.removeEventListener("click", onClick);
      host.root.removeEventListener("wheel", onWheel);
      host.root.removeEventListener("keydown", onKeyDown);
      host.root.removeEventListener("focusin", onFocusIn);
      host.root.removeEventListener("contextmenu", onContextMenu, true);
      win.removeEventListener("keydown", onModifierKeyDown, true);
      win.removeEventListener("keyup", onModifierKeyUp, true);
      win.removeEventListener("blur", onWindowBlur);
      delete host.root.dataset.dragBackend;
      delete host.root.dataset.modActive;
      delete host.root.dataset.canvasPanning;
      delete host.root.dataset.elementsMoving;
      delete host.root.dataset.windowDrag;
    },
    setDragPreview(mode) {
      dragPreview = mode;
    },
    get dragBackend() {
      return dragBackend;
    },
    setDragBackend,
    get modifierKey() {
      return modifierKey;
    },
    setModifierKey,
    syncAfterRender() {
      nativeBackend?.syncAfterRender();
      if (modActive && !modSuspended && !drag && !modResize && !canvasPan && !elementsMove) {
        if (modifierKey && modifierHeld) {
          ensureModShield();
          refreshModifierTarget(true);
        } else if (!modSuspended) {
          clearModifierState();
        }
      }
    },
  };
}

/** Exported for tests / hosts that mirror the drop logic. */
export type { NodeBox };
