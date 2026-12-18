/**
 * Pointer and keyboard interaction for the v0.1.0 renderer.
 *
 * - Pointer Events with `setPointerCapture`; no HTML5 drag-and-drop.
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
  dropIndexInPipe,
  findNodePosition,
  focusTargetInSubtree,
  isAncestor,
  isRootPipe,
  nodeSizeLimits,
  parentPipeOf,
  NIRI_MODIFIER,
  planLayoutAction,
  resolveLayoutKey,
  type LayoutAction,
  type CommandBounds,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutGeometry,
  type NodeBox,
  type NodeId,
  type PaneId,
  type Pipe,
  type Size,
  resolveDoubleClickInterval,
  resolveDragOutPopout,
  resolveLongPressDuration,
  resolveMaxLengthPx,
  resolvePipeTraits,
  resolveResizeMode,
} from "@niri-layout/core";
import type { ActivateOptions } from "./activation.ts";
import { createFrameScheduler, type FrameScheduler } from "./resize.ts";
import { createAutoScroller, type AutoScroller } from "./scroll.ts";
import { isInteractiveTarget, readVar, setTranslate, stripAxis } from "./dom.ts";
import { defaultLayoutI18n, translatorFor, type LayoutI18n } from "./i18n.ts";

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
  /** Edge auto-scroll while dragging/resizing. Default enabled. */
  autoScroll?: { edge?: number; maxSpeed?: number } | false;
  /** Keyboard resize step in px. Default 40. */
  resizeStep?: number;
  /** Primary keyboard modifier for layout shortcuts. Default "Alt". */
  keymapModifier?: "Alt" | "Control" | "Meta";
  /** Touch/pen long-press delay (ms) before a strip chip starts dragging. Default 320. */
  chipLongPressMs?: number;
  /** Hold delay (ms) on a splitter to toggle extend/resize on release. Default 500. */
  splitterLongPressMs?: number;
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
    popout: "layer" | "pip" | "window" | "tab";
  }) => boolean | void;
}

export interface Interactions {
  destroy(): void;
  cancel(): boolean;
  readonly dragging: boolean;
  readonly resizing: boolean;
  /** Switch drag preview at runtime (also available through mount option `interactive.dragPreview`). */
  setDragPreview(mode: "label" | "element"): void;
}

type PaneDropDirection = "top" | "right" | "bottom" | "left";
type PaneDropZone = "inner" | "outer";

type DropTarget =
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

type DragSource = "pane" | "chip" | "label";
type DragMode = "mouse" | "pending" | "scroll" | "ignore" | "drag";

interface NodeDragState {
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
  lastClientX: number;
  lastClientY: number;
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
  ghost: HTMLElement | null;
  ghostOffsetX: number;
  ghostOffsetY: number;
  dropLine: HTMLElement | null;
  dropLineParent: HTMLElement | null;
  indicator: HTMLElement | null;
  indicatorParent: HTMLElement | null;
  highlighted: HTMLElement | null;
  hint: HTMLElement | null;
  target: DropTarget | null;
  hoist: boolean;
}

interface ResizeState {
  pointerId: number;
  pointerType: string;
  nodeId: NodeId;
  nextNodeId: NodeId | null;
  parentPipeId: NodeId;
  axis: "x" | "y";
  mode: "extend" | "resize";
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
  const longPressMsFor = (kind: "chip" | "splitter"): number => {
    const docNow = host.getDoc();
    const docValue = docNow.longPressDuration;
    if (typeof docValue === "number" && Number.isFinite(docValue) && docValue > 0) {
      return Math.max(1, docValue);
    }
    const override = kind === "chip" ? config.chipLongPressMs : config.splitterLongPressMs;
    if (override !== undefined && Number.isFinite(override) && override > 0) {
      return Math.max(1, override);
    }
    return Math.max(1, resolveLongPressDuration(docNow));
  };
  const middleClickClose = config.middleClickClose ?? true;
  const threeFingerScroll = config.threeFingerScroll ?? true;
  const scheduler: FrameScheduler = createFrameScheduler();
  const scrollers = new Map<HTMLElement, AutoScroller>();
  const CHIPS = ".nl-pipe-strip-tab";

  function stripScrollAxis(element: Element | null): "x" | "y" {
    const strip = element?.closest<HTMLElement>(".nl-pipe-strip");
    return stripAxis(
      strip?.dataset.stripPosition ?? strip?.closest<HTMLElement>(".nl-pipe")?.dataset.stripPosition,
    );
  }

  function dropOffsetInPipe(
    pipeId: NodeId,
    box: NodeBox,
    clientX: number,
    clientY: number,
  ): number {
    const pipeEl = host.getNodeElement(pipeId);
    const scroller = host.getScrollElement(pipeId) ?? pipeEl;
    const rect = (scroller ?? pipeEl)?.getBoundingClientRect();
    if (!rect) return 0;
    return box.flowAxis === "x"
      ? clientX - rect.left + (scroller?.scrollLeft ?? 0)
      : clientY - rect.top + (scroller?.scrollTop ?? 0);
  }

  let drag: NodeDragState | null = null;
  let resize: ResizeState | null = null;
  let cornerResize: CornerResizeState | null = null;
  let stripSwipe: StripSwipeState | null = null;
  let suppressClick = false;
  let suppressTimer: number | null = null;
  let lastLayoutDoubleClick: { key: string; time: number; x: number; y: number } | null = null;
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

  // --- drag preview helpers ------------------------------------------------
  // The preview lives on <body> (never clipped by the layout root). Ghost and
  // hint elements carry data-theme/data-density and share the layout token
  // scope from LAYOUT_STYLES, so no per-gesture computed-style copying is needed.
  function stripCloneIdentity(root: HTMLElement): void {
    const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
    for (const item of elements) {
      item.removeAttribute("data-node-id");
      item.removeAttribute("data-pane-id");
      item.removeAttribute("data-layer-id");
      item.removeAttribute("data-pipe-id");
      item.removeAttribute("data-child-id");
      item.removeAttribute("id");
      item.removeAttribute("tabindex");
      item.setAttribute("aria-hidden", "true");
      item.removeAttribute("role");
    }
  }

  function createElementGhost(
    sourceEl: HTMLElement | null,
    label: string,
    pointerX: number,
    pointerY: number,
  ): { ghost: HTMLElement; offsetX: number; offsetY: number } {
    const useElement = dragPreview === "element" && sourceEl;
    if (!useElement) {
      const ghost = doc.createElement("div");
      ghost.className = "nl-drag-ghost";
      ghost.textContent = label;
      if (host.root.dataset.theme) ghost.dataset.theme = host.root.dataset.theme;
      if (host.root.dataset.density) ghost.dataset.density = host.root.dataset.density;
      doc.body.appendChild(ghost);
      return { ghost, offsetX: 24, offsetY: 16 };
    }
    const source = sourceEl!;
    const rect = source.getBoundingClientRect();
    const ghost = doc.createElement("div");
    ghost.className = "nl-drag-ghost is-element nl-root";
    if (host.root.dataset.theme) ghost.dataset.theme = host.root.dataset.theme;
    if (host.root.dataset.density) ghost.dataset.density = host.root.dataset.density;
    if (host.root.dataset.splitters) ghost.dataset.splitters = host.root.dataset.splitters;
    const clone = source.cloneNode(true) as HTMLElement;
    stripCloneIdentity(clone);
    clone.removeAttribute("aria-hidden");
    clone.removeAttribute("aria-current");
    clone.classList.remove("is-active", "is-drag-source", "is-drop-target");
    clone.style.transform = "none";
    clone.style.left = "0";
    clone.style.top = "0";
    clone.style.position = "relative";
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;
    clone.style.margin = "0";
    ghost.appendChild(clone);
    doc.body.appendChild(ghost);
    return {
      ghost,
      offsetX: Math.max(0, Math.min(rect.width, pointerX - rect.left)),
      offsetY: Math.max(0, Math.min(rect.height, pointerY - rect.top)),
    };
  }

  function positionGhost(
    ghost: HTMLElement | null,
    offsetX: number,
    offsetY: number,
    x: number,
    y: number,
  ): void {
    if (!ghost) return;
    setTranslate(ghost, x - offsetX, y - offsetY);
  }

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
    const mode = resize ? resize.mode : trailing ? "extend" : resolveResizeMode(docNow);
    const activePaneId = activeLayer(docNow)?.activePaneId ?? null;
    const activeBox = activePaneId ? geometry.byId.get(activePaneId) : undefined;
    const containsActive = (id: NodeId): boolean =>
      activePaneId !== null && isAncestor(docNow, id, activePaneId);

    if (mode === "resize" && nextBox) {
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

  const onPointerOver = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const edge = target.closest<HTMLElement>(".nl-splitter");
    if (!edge) return;
    hoveredEdge = edge;
    if (!resize) applyEdgeHighlight();
  };

  const onPointerOut = (event: PointerEvent): void => {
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
    if (node.kind === "pane") host.emit({ type: "remove-pane", paneId: childId });
    else host.emit({ type: "remove-pipe", pipeId: childId });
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

  // --- pointer down -------------------------------------------------------

  const onPointerDown = (event: PointerEvent): void => {
    const earlyTarget = event.target as Element | null;
    if (earlyTarget instanceof Element && event.button === 1) {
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
    if (event.button !== 0 || !event.isPrimary) return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;

    // The embedded settings panel owns its own pointer/click interactions
    // (width handles, splitters, reorder drags, root link). Never start a doc
    // strip gesture or pointer capture from inside it.
    if (target.closest(".nl-pipe-settings")) return;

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
          dragEnabled,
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
        dragEnabled,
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
    if (host.isPaneExclusive(paneId) && !inHeader) return;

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
      dragEnabled,
      scrollEl: null,
      scrollAxis: "x",
      startScroll: 0,
    });
  };

  const onPointerMove = (event: PointerEvent): void => {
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
      ghost: null,
      ghostOffsetX: 24,
      ghostOffsetY: 16,
      dropLine: null,
      dropLineParent: null,
      indicator: null,
      indicatorParent: null,
      highlighted: null,
      hint: null,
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
      }, longPressMsFor("chip"));
    }
    return state;
  }

  function beginNodeDrag(state: NodeDragState): void {
    if (drag !== state || state.started) return;
    state.started = true;
    state.mode = "drag";
    if (state.source !== "pane") suppressNextClick();
    try {
      state.grabEl.setPointerCapture(state.pointerId);
    } catch {
      // capture is best effort; window listeners still finish the gesture
    }
    state.grabEl.classList.add("is-drag-source");
    const sourceEl =
      state.source === "pane"
        ? (host.getPaneElement(state.nodeId) ?? state.grabEl)
        : (host.getNodeElement(state.nodeId) ?? state.grabEl);
    const preview = createElementGhost(
      sourceEl,
      state.label,
      state.lastClientX,
      state.lastClientY,
    );
    state.ghost = preview.ghost;
    state.ghostOffsetX = preview.offsetX;
    state.ghostOffsetY = preview.offsetY;
    host.setDragging(true);
    updateDrag();
  }

  function dragValidParent(
    docNow: LayoutDoc,
    pipeId: NodeId,
    nodeId: NodeId,
    isPipe: boolean,
  ): boolean {
    const pipe = docNow.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return false;
    if (!isPipe) return true;
    return pipeId !== nodeId && !isAncestor(docNow, nodeId, pipeId);
  }

  function stripChips(tabs: HTMLElement, draggedId: NodeId): HTMLElement[] {
    return Array.from(tabs.querySelectorAll<HTMLElement>(CHIPS)).filter(
      (item) => item.dataset.childId !== draggedId,
    );
  }

  function chipIndexFromStrip(
    tabs: HTMLElement | null,
    clientX: number,
    clientY: number,
    draggedId: NodeId,
  ): number {
    if (!tabs) return 0;
    const vertical = stripScrollAxis(tabs) === "y";
    const chips = stripChips(tabs, draggedId);
    for (let index = 0; index < chips.length; index += 1) {
      const rect = chips[index]!.getBoundingClientRect();
      const midpoint = vertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
      if ((vertical ? clientY : clientX) < midpoint) return index;
    }
    return chips.length;
  }

  /** Direct child representative elements of targetPipeId inside the global single tabs bar. */
  function singleBarDirectItems(
    docNow: LayoutDoc,
    tabs: HTMLElement,
    rootPipeId: NodeId,
    targetPipeId: NodeId,
  ): HTMLElement[] {
    const targetPipe = docNow.nodes[targetPipeId];
    if (!targetPipe || targetPipe.kind !== "pipe") return [];
    let items: HTMLElement[];
    if (targetPipeId === rootPipeId) {
      items = Array.from(tabs.children).filter((child): child is HTMLElement => {
        if (!(child instanceof HTMLElement)) return false;
        if (child.classList.contains("nl-pipe-strip-label")) return false;
        if (child.classList.contains("nl-drop-line")) return false;
        if (child.classList.contains("nl-drop-indicator")) return false;
        return (
          child.matches("[data-single-tab-group-wrap]") ||
          child.matches(".nl-single-tab-leaf")
        );
      });
    } else {
      const wrap = Array.from(
        tabs.querySelectorAll<HTMLElement>("[data-single-tab-group-wrap]"),
      ).find((item) => item.dataset.singleTabGroupWrap === targetPipeId);
      const members = wrap?.querySelector<HTMLElement>(":scope > .nl-single-tab-group-members");
      if (!members) return [];
      items = Array.from(members.children).filter((child): child is HTMLElement => {
        if (!(child instanceof HTMLElement)) return false;
        return (
          child.matches("[data-single-tab-group-wrap]") ||
          child.matches(".nl-single-tab-leaf")
        );
      });
    }
    const childIds = new Set(targetPipe.children);
    return items.filter((item) => {
      const id = item.matches("[data-single-tab-group-wrap]")
        ? item.dataset.singleTabGroupWrap
        : item.dataset.childId;
      return id !== undefined && childIds.has(id);
    });
  }

  function singleBarItemId(item: HTMLElement): NodeId | undefined {
    return item.matches("[data-single-tab-group-wrap]")
      ? item.dataset.singleTabGroupWrap
      : item.dataset.childId;
  }

  function singleBarInsertionIndexFromAnchor(
    pipe: Pipe,
    draggedId: NodeId,
    anchorId: NodeId | null,
    after: boolean,
  ): number {
    const rest = pipe.children.filter((id) => id !== draggedId);
    if (anchorId === null) return rest.length;
    if (anchorId === draggedId) {
      const original = pipe.children.indexOf(draggedId);
      return original < 0 ? rest.length : Math.min(original, rest.length);
    }
    const at = rest.indexOf(anchorId);
    return at < 0 ? rest.length : at + (after ? 1 : 0);
  }

  function singleBarDirectItemElement(
    docNow: LayoutDoc,
    tabs: HTMLElement,
    rootPipeId: NodeId,
    targetPipeId: NodeId,
    childId: NodeId,
  ): HTMLElement | null {
    return (
      singleBarDirectItems(docNow, tabs, rootPipeId, targetPipeId).find(
        (item) => singleBarItemId(item) === childId,
      ) ?? null
    );
  }

  function resolveSingleBarStripTarget(
    docNow: LayoutDoc,
    tabs: HTMLElement,
    rootPipeId: NodeId,
    under: Element,
    state: NodeDragState,
    clientX: number,
    clientY: number,
  ): Extract<DropTarget, { kind: "strip" }> | null {
    const axis = stripScrollAxis(tabs);
    const pointAfter = (el: HTMLElement): boolean => {
      const rect = el.getBoundingClientRect();
      const midpoint = axis === "y" ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
      return (axis === "y" ? clientY : clientX) >= midpoint;
    };
    const makeTarget = (
      parentId: NodeId,
      anchorId: NodeId | null,
      after: boolean,
      visualAnchorEl?: HTMLElement,
    ): Extract<DropTarget, { kind: "strip" }> | null => {
      if (!dragValidParent(docNow, parentId, state.nodeId, state.isPipe)) return null;
      const parentPipe = docNow.nodes[parentId];
      if (!parentPipe || parentPipe.kind !== "pipe") return null;
      return {
        kind: "strip",
        parentId,
        index: singleBarInsertionIndexFromAnchor(
          parentPipe,
          state.nodeId,
          anchorId,
          after,
        ),
        singleBar: true,
        rootPipeId,
        anchorId,
        after,
        ...(visualAnchorEl ? { visualAnchorEl } : {}),
      };
    };
    const nearestItem = (items: HTMLElement[]): HTMLElement | null => {
      if (items.length === 0) return null;
      for (const item of items) {
        const rect = item.getBoundingClientRect();
        const midpoint = axis === "y" ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
        if ((axis === "y" ? clientY : clientX) < midpoint) return item;
      }
      return items.at(-1)!;
    };

    const header = under.closest<HTMLElement>(".nl-single-tab-group-header");
    if (header?.dataset.singleTabGroup && header.dataset.pipeId) {
      const groupId = header.dataset.singleTabGroup;
      const parentPipeId = header.dataset.pipeId;
      const wrap = header.closest<HTMLElement>("[data-single-tab-group-wrap]") ?? header;
      if (state.isPipe) {
        // Reorder/move the dragged pipe relative to the hovered group header.
        return makeTarget(parentPipeId, groupId, pointAfter(header), wrap);
      }
      // Pane dropped on a group header joins that group's children; put the
      // insertion line at the rendered group edge or its first/last member.
      const groupPipe = docNow.nodes[groupId];
      if (!groupPipe || groupPipe.kind !== "pipe") return null;
      const rest = groupPipe.children.filter((id) => id !== state.nodeId);
      if (rest.length === 0) return makeTarget(groupId, null, true, header);
      const after = pointAfter(header);
      const anchorId = after ? rest.at(-1)! : rest[0]!;
      const anchorEl =
        singleBarDirectItemElement(docNow, tabs, rootPipeId, groupId, anchorId) ??
        header;
      return makeTarget(groupId, anchorId, after, anchorEl);
    }

    const leaf = under.closest<HTMLElement>(".nl-single-tab-leaf, .nl-single-tab-proxy");
    if (leaf?.dataset.childId && leaf.dataset.pipeId) {
      // Includes collapsed proxies: `data-pipe-id` is the active pane's real
      // parent pipe, not the visually enclosing collapsed wrapper.
      return makeTarget(
        leaf.dataset.pipeId,
        leaf.dataset.childId,
        pointAfter(leaf),
        leaf,
      );
    }

    const members = under.closest<HTMLElement>(".nl-single-tab-group-members");
    if (members) {
      const ownerWrap = members.closest<HTMLElement>("[data-single-tab-group-wrap]");
      const ownerId = ownerWrap?.dataset.singleTabGroupWrap;
      if (!ownerId) return null;
      const items = singleBarDirectItems(docNow, tabs, rootPipeId, ownerId);
      const hit = nearestItem(items);
      if (hit) {
        return makeTarget(
          ownerId,
          singleBarItemId(hit) ?? null,
          pointAfter(hit),
          hit,
        );
      }
      return makeTarget(ownerId, null, true, ownerWrap ?? members);
    }

    const wrap = under.closest<HTMLElement>("[data-single-tab-group-wrap]");
    if (wrap?.dataset.singleTabGroupWrap) {
      const parentId =
        wrap.parentElement?.closest<HTMLElement>("[data-single-tab-group-wrap]")?.dataset
          .singleTabGroupWrap ?? rootPipeId;
      return makeTarget(
        parentId,
        wrap.dataset.singleTabGroupWrap,
        pointAfter(wrap),
        wrap,
      );
    }

    const items = singleBarDirectItems(docNow, tabs, rootPipeId, rootPipeId);
    const hit = nearestItem(items);
    if (hit) {
      return makeTarget(
        rootPipeId,
        singleBarItemId(hit) ?? null,
        pointAfter(hit),
        hit,
      );
    }
    return makeTarget(rootPipeId, null, true, tabs);
  }

  function positionSingleBarDropLine(
    line: HTMLElement,
    tabs: HTMLElement,
    target: Extract<DropTarget, { kind: "strip" }>,
    docNow: LayoutDoc,
  ): void {
    const rootPipeId = target.rootPipeId ?? target.parentId;
    let anchorEl = target.visualAnchorEl ?? null;
    if (target.anchorId) {
      const direct = singleBarDirectItemElement(
        docNow,
        tabs,
        rootPipeId,
        target.parentId,
        target.anchorId,
      );
      if (direct) anchorEl = direct;
    }
    if (anchorEl === tabs || anchorEl === null) {
      line.dataset.dropScope = "single";
      line.style.transform = stripScrollAxis(tabs) === "y" ? "translateY(2px)" : "translateX(2px)";
      return;
    }
    const vertical = stripScrollAxis(tabs) === "y";
    const tabsRect = tabs.getBoundingClientRect();
    const anchorRect = anchorEl.getBoundingClientRect();
    const after = target.after ?? false;
    line.dataset.dropScope = "single";
    let offset: number;
    if (vertical) {
      offset = after
        ? anchorRect.bottom - tabsRect.top + tabs.scrollTop + 1
        : anchorRect.top - tabsRect.top + tabs.scrollTop - 1;
      line.style.transform = `translateY(${offset}px)`;
    } else {
      offset = after
        ? anchorRect.right - tabsRect.left + tabs.scrollLeft + 1
        : anchorRect.left - tabsRect.left + tabs.scrollLeft - 1;
      line.style.transform = `translateX(${offset}px)`;
    }
  }

  function setDragGhostDetach(state: NodeDragState, detach: boolean): void {
    const ghost = state.ghost;
    if (!ghost) return;
    ghost.classList.toggle("is-detach", detach);
    if (ghost.classList.contains("is-element")) return;
    const detachLabel = t(state.isPipe ? "dom.drop.detachPipe" : "dom.drop.detachPane");
    ghost.textContent = detach ? `${state.label} · ${detachLabel}` : state.label;
  }

  function ensureDragDropLine(state: NodeDragState, tabs: HTMLElement): HTMLElement {
    if (state.dropLine && state.dropLineParent === tabs) return state.dropLine;
    state.dropLine?.remove();
    const line = doc.createElement("div");
    line.className = "nl-drop-line";
    line.setAttribute("aria-hidden", "true");
    tabs.appendChild(line);
    state.dropLine = line;
    state.dropLineParent = tabs;
    return line;
  }

  function positionDragDropLine(
    line: HTMLElement,
    tabs: HTMLElement,
    index: number,
    draggedId: NodeId,
  ): void {
    const chips = stripChips(tabs, draggedId);
    const vertical = stripScrollAxis(tabs) === "y";
    let offset = 2;
    if (chips.length > 0) {
      if (index >= chips.length) {
        const last = chips.at(-1)!;
        offset = vertical
          ? last.offsetTop + last.offsetHeight + 1
          : last.offsetLeft + last.offsetWidth + 1;
      } else {
        const next = chips[Math.max(0, index)]!;
        offset = (vertical ? next.offsetTop : next.offsetLeft) - 1;
      }
    }
    line.style.transform = vertical ? `translateY(${offset}px)` : `translateX(${offset}px)`;
  }

  function removeDragDropLine(state: NodeDragState): void {
    if (state.dropLine) {
      delete state.dropLine.dataset.dropKind;
      delete state.dropLine.dataset.dropPipeId;
      delete state.dropLine.dataset.dropIndex;
      delete state.dropLine.dataset.dropScope;
      delete state.dropLine.dataset.dropAnchorId;
      delete state.dropLine.dataset.dropAfter;
      state.dropLine.remove();
    }
    state.dropLine = null;
    state.dropLineParent = null;
  }

  function ensureDragIndicator(state: NodeDragState, track: HTMLElement): HTMLElement {
    if (state.indicator && state.indicatorParent === track) return state.indicator;
    state.indicator?.remove();
    const indicator = doc.createElement("div");
    indicator.className = "nl-drop-indicator";
    indicator.setAttribute("aria-hidden", "true");
    track.appendChild(indicator);
    state.indicator = indicator;
    state.indicatorParent = track;
    return indicator;
  }

  function removeDragIndicator(state: NodeDragState): void {
    state.indicator?.remove();
    state.indicator = null;
    state.indicatorParent = null;
  }

  function highlightDrag(
    state: NodeDragState,
    element: HTMLElement | null,
    kind = "",
  ): void {
    if (state.highlighted === element) {
      if (element) element.dataset.dropTargetKind = kind;
      return;
    }
    state.highlighted?.classList.remove("is-drop-target");
    if (state.highlighted) delete state.highlighted.dataset.dropTargetKind;
    if (element) {
      element.classList.add("is-drop-target");
      element.dataset.dropTargetKind = kind;
    }
    state.highlighted = element;
  }

  function hideDragHint(state: NodeDragState): void {
    state.hint?.remove();
    state.hint = null;
  }

  function ensureDragHint(
    state: NodeDragState,
    pointerX: number,
    pointerY: number,
  ): HTMLElement {
    if (!state.hint) {
      const hint = doc.createElement("div");
      hint.className = "nl-drop-hint";
      hint.setAttribute("aria-hidden", "true");
      if (host.root.dataset.theme) hint.dataset.theme = host.root.dataset.theme;
      if (host.root.dataset.density) hint.dataset.density = host.root.dataset.density;
      doc.body.appendChild(hint);
      state.hint = hint;
    }
    const hint = state.hint;
    hint.style.transform = `translate3d(${pointerX - 18}px, ${pointerY + 18}px, 0) translateX(-100%)`;
    return hint;
  }

  function showPipeDragHint(
    state: NodeDragState,
    parentId: NodeId,
    docNow: LayoutDoc,
    pointerX: number,
    pointerY: number,
  ): void {
    const hint = ensureDragHint(state, pointerX, pointerY);
    hint.dataset.zone = "pipe";
    hint.dataset.kind = "pipe";
    const targetPipe = docNow.nodes[parentId];
    const pipeName =
      targetPipe?.kind === "pipe" ? (targetPipe.label ?? targetPipe.id) : parentId;
    hint.textContent = t("dom.drop.intoPipe", { pipe: pipeName });
  }

  function paneDropText(
    state: NodeDragState,
    target: Extract<DropTarget, { kind: "pane" }>,
    docNow: LayoutDoc,
  ): string {
    const targetPipe = docNow.nodes[target.parentId];
    const pipeName =
      targetPipe?.kind === "pipe" ? (targetPipe.label ?? targetPipe.id) : target.parentId;
    const sourcePos = findNodePosition(docNow, state.nodeId);
    const sameParent = sourcePos?.parentId === target.parentId;
    if (target.hoist) return t("dom.drop.hoist", { pipe: pipeName });
    if (target.mode === "group") {
      const vertical = target.direction === "top" || target.direction === "bottom";
      return t("dom.drop.newPipe", {
        orientation: t(vertical ? "dom.drop.orientations.vertical" : "dom.drop.orientations.horizontal"),
        pipe: pipeName,
      });
    }
    const before = target.direction === "top" || target.direction === "left";
    const position = t(before ? "dom.drop.positions.before" : "dom.drop.positions.after");
    return sameParent
      ? t("dom.drop.reorder", { pipe: pipeName, position })
      : t("dom.drop.join", { pipe: pipeName, position });
  }

  function showDragHint(
    state: NodeDragState,
    target: Extract<DropTarget, { kind: "pane" }>,
    docNow: LayoutDoc,
    pointerX: number,
    pointerY: number,
  ): void {
    const hint = ensureDragHint(state, pointerX, pointerY);
    hint.dataset.zone = target.zone;
    hint.dataset.kind = target.hoist ? "hoist" : target.mode;
    hint.textContent = paneDropText(state, target, docNow);
  }

  function resetIndicator(indicator: HTMLElement): void {
    indicator.className = "nl-drop-indicator";
    indicator.removeAttribute("data-direction");
    delete indicator.dataset.zone;
    delete indicator.dataset.kind;
    delete indicator.dataset.highlight;
    delete indicator.dataset.dropKind;
    delete indicator.dataset.dropPipeId;
    delete indicator.dataset.dropIndex;
    delete indicator.dataset.dropTargetPaneId;
    delete indicator.dataset.dropMode;
    if (indicator.childElementCount > 0) indicator.replaceChildren();
  }

  /** Central diamond threshold in normalized pane coords (nx,ny in -1..1). */
  const PANE_DIAMOND_THRESHOLD = 0.75;

  function placePaneZoneIndicator(
    indicator: HTMLElement,
    parentBox: NodeBox,
    targetPaneBox: NodeBox,
    target: Extract<DropTarget, { kind: "pane" }>,
  ): void {
    if (!indicator.querySelector(".nl-pane-drop-diamond")) {
      indicator.replaceChildren();
      for (const zone of ["top", "right", "bottom", "left"] as const) {
        const wedge = doc.createElement("span");
        wedge.className = `nl-pane-drop-zone is-${zone}`;
        wedge.dataset.zone = zone;
        indicator.appendChild(wedge);
      }
      const diamond = doc.createElement("span");
      diamond.className = "nl-pane-drop-diamond";
      for (const part of ["top", "right", "bottom", "left"] as const) {
        const segment = doc.createElement("span");
        segment.className = `nl-pane-drop-diamond-part is-${part}`;
        segment.dataset.part = part;
        diamond.appendChild(segment);
      }
      indicator.appendChild(diamond);
    }
    indicator.className = "nl-drop-indicator is-pane-zone";
    indicator.removeAttribute("data-axis");
    indicator.dataset.direction = target.direction;
    indicator.dataset.zone = target.zone;
    indicator.dataset.kind = target.hoist ? "hoist" : target.mode;
    const directionAxis = target.direction === "top" || target.direction === "bottom" ? "y" : "x";
    const outerAction = directionAxis === parentBox.flowAxis ? "move" : "group";
    indicator.dataset.highlight = outerAction === target.mode ? "wedge" : "kite";
    const width = Math.max(0, targetPaneBox.width);
    const height = Math.max(0, targetPaneBox.height);
    indicator.style.width = `${width}px`;
    indicator.style.height = `${height}px`;
    indicator.style.transform = `translate3d(${Math.max(0, targetPaneBox.x - parentBox.inner.x)}px, ${Math.max(0, targetPaneBox.y - parentBox.inner.y)}px, 0)`;
  }

  function placePipeIndicator(
    indicator: HTMLElement,
    targetBox: NodeBox,
    index: number,
    draggedId: NodeId,
    geometry: LayoutGeometry,
  ): void {
    resetIndicator(indicator);
    const axis = targetBox.flowAxis ?? "x";
    const inner = targetBox.inner;
    const gap = targetBox.gap ?? geometry.options.gap;
    const children = targetBox.childIds
      .map((childId) => geometry.byId.get(childId))
      .filter((child): child is NodeBox => child !== undefined && child.id !== draggedId);
    let offset: number;
    if (children.length === 0) {
      offset = 0;
    } else if (index >= children.length) {
      const last = children.at(-1)!;
      offset =
        (axis === "x" ? last.x + last.width - inner.x : last.y + last.height - inner.y) + gap / 2;
    } else {
      const next = children[Math.max(0, index)]!;
      offset = (axis === "x" ? next.x - inner.x : next.y - inner.y) - gap / 2;
    }
    indicator.dataset.axis = axis;
    if (axis === "x") {
      indicator.style.width = "3px";
      indicator.style.height = `${Math.max(0, inner.height)}px`;
      indicator.style.transform = `translate3d(${Math.max(0, offset - 1)}px, 0, 0)`;
    } else {
      indicator.style.width = `${Math.max(0, inner.width)}px`;
      indicator.style.height = "3px";
      indicator.style.transform = `translate3d(0, ${Math.max(0, offset - 1)}px, 0)`;
    }
  }

  function dropZone(
    clientX: number,
    clientY: number,
    rect: DOMRect,
  ): { zone: PaneDropZone; direction: PaneDropDirection } {
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const dx = clientX - (rect.left + width / 2);
    const dy = clientY - (rect.top + height / 2);
    const nx = dx / Math.max(1, width / 2);
    const ny = dy / Math.max(1, height / 2);
    const direction: PaneDropDirection =
      Math.abs(ny) > Math.abs(nx)
        ? dy < 0
          ? "top"
          : "bottom"
        : dx < 0
          ? "left"
          : dx > 0
            ? "right"
            : "bottom";
    const zone: PaneDropZone =
      Math.abs(nx) + Math.abs(ny) <= PANE_DIAMOND_THRESHOLD ? "inner" : "outer";
    return { zone, direction };
  }

  function resolveDragTarget(state: NodeDragState, clientX: number, clientY: number): DropTarget | null {
    const rect = host.root.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return { kind: "detach" };
    }
    const docNow = host.getDoc();
    const geometry = host.getGeometry();
    const under = doc.elementFromPoint(clientX, clientY);
    if (!(under instanceof Element) || !host.root.contains(under)) return null;
    if (under.closest(".nl-pipe-settings") || under.closest(".nl-settings-panel")) return null;

    // Tabs bar / strip: both title drags and chip drags insert at the strip index.
    const stripEl = under.closest<HTMLElement>(".nl-pipe-strip");
    if (stripEl) {
      const pipeId = stripEl.dataset.pipeId;
      if (!pipeId) return null;
      const tabs = stripEl.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (tabs?.classList.contains("nl-single-tabs-track")) {
        // Global single tabs bar projects the whole pipe tree into the root
        // strip. Resolve the semantic target pipe + anchor from the hit element
        // so small moves inside a nested group never ungroup to root.
        return resolveSingleBarStripTarget(
          docNow,
          tabs,
          pipeId,
          under,
          state,
          clientX,
          clientY,
        );
      }
      if (!dragValidParent(docNow, pipeId, state.nodeId, state.isPipe)) return null;
      return {
        kind: "strip",
        parentId: pipeId,
        index: chipIndexFromStrip(tabs, clientX, clientY, state.nodeId),
      };
    }

    const pipeEl = under.closest<HTMLElement>(".nl-pipe");
    const pipeId = pipeEl?.dataset.nodeId;
    if (!pipeEl || !pipeId) return null;
    const box = geometry.byId.get(pipeId);
    if (!box || box.flowAxis === null) return null;
    if (!dragValidParent(docNow, pipeId, state.nodeId, state.isPipe)) return null;

    const paneEl = under.closest<HTMLElement>(".nl-pane");
    if (!state.isPipe && paneEl) {
      const targetPaneId = paneEl.dataset.nodeId ?? paneEl.dataset.paneId;
      if (targetPaneId && targetPaneId !== state.nodeId) {
        const position = findNodePosition(docNow, targetPaneId);
        const targetPipe = docNow.nodes[pipeId];
        if (position && position.parentId === pipeId && targetPipe?.kind === "pipe") {
          const paneRect = paneEl.getBoundingClientRect();
          const { zone, direction } = dropZone(clientX, clientY, paneRect);
          const remaining = targetPipe.children.filter((childId) => childId !== state.nodeId);
          const targetIndex = remaining.indexOf(targetPaneId);
          if (targetIndex >= 0) {
            const after = direction === "bottom" || direction === "right";
            const axis = direction === "top" || direction === "bottom" ? "y" : "x";
            const wantsGroup = zone === "inner" || axis !== targetPipe.flowAxis;
            if (!wantsGroup) {
              return {
                kind: "pane",
                mode: "move",
                parentId: pipeId,
                index: targetIndex + (after ? 1 : 0),
                targetPaneId,
                direction,
                zone,
                hoist: false,
              };
            }
            if (state.hoist) {
              let currentId: NodeId | null = pipeId;
              let branchId: NodeId | null = null;
              let ancestor: Pipe | null = null;
              const seen = new Set<NodeId>();
              while (currentId && !seen.has(currentId)) {
                seen.add(currentId);
                const currentPos = findNodePosition(docNow, currentId);
                if (!currentPos) break;
                const parent = docNow.nodes[currentPos.parentId];
                if (!parent || parent.kind !== "pipe") break;
                branchId = currentId;
                if (parent.flowAxis === axis) {
                  ancestor = parent;
                  break;
                }
                currentId = currentPos.parentId;
              }
              if (ancestor && branchId) {
                const ancestorRemaining = ancestor.children.filter(
                  (childId) => childId !== state.nodeId,
                );
                const branchIndex = ancestorRemaining.indexOf(branchId);
                if (branchIndex >= 0) {
                  return {
                    kind: "pane",
                    mode: "move",
                    parentId: ancestor.id,
                    index: branchIndex + (after ? 1 : 0),
                    targetPaneId,
                    direction,
                    zone,
                    hoist: true,
                  };
                }
              }
            }
            const grouped = new Set<NodeId>([state.nodeId, targetPaneId]);
            const targetIndexAll = targetPipe.children.indexOf(targetPaneId);
            const index = targetPipe.children
              .slice(0, targetIndexAll)
              .filter((childId) => !grouped.has(childId)).length;
            return {
              kind: "pane",
              mode: "group",
              parentId: pipeId,
              index,
              targetPaneId,
              direction,
              zone,
              hoist: false,
            };
          }
        }
      }
    }

    const offset = dropOffsetInPipe(pipeId, box, clientX, clientY);
    const index = dropIndexInPipe(geometry, pipeId, offset, state.nodeId);
    return { kind: "pipe", parentId: pipeId, index };
  }

  function updateDrag(): void {
    const state = drag;
    if (!state?.started) return;
    const pointerX = state.lastClientX;
    const pointerY = state.lastClientY;
    positionGhost(state.ghost, state.ghostOffsetX, state.ghostOffsetY, pointerX, pointerY);

    const target = resolveDragTarget(state, pointerX, pointerY);
    state.target = target;
    if (!target) announce("");
    else if (target.kind === "detach") announce(t(state.isPipe ? "dom.drop.detachPipe" : "dom.drop.detachPane"));
    else if (target.kind === "strip" || target.kind === "pipe") {
      const pipe = host.getDoc().nodes[target.parentId];
      const pipeName = pipe?.kind === "pipe" ? (pipe.label ?? pipe.id) : target.parentId;
      announce(t("dom.drop.intoPipe", { pipe: pipeName }));
    } else announce(paneDropText(state, target, host.getDoc()));
    host.root.classList.remove("is-detaching");
    setDragGhostDetach(state, false);
    // Keep indicator/line/hint elements alive across frames; only remove the
    // visuals the current target does not use.
    let keepLine = false;
    let keepIndicator = false;
    let keepHint = false;
    const trimVisuals = (): void => {
      if (!keepLine) removeDragDropLine(state);
      if (!keepIndicator) removeDragIndicator(state);
      if (!keepHint) hideDragHint(state);
    };

    if (!target) {
      highlightDrag(state, null);
      stopAutoScroll();
      trimVisuals();
      return;
    }
    if (target.kind === "detach") {
      highlightDrag(state, null);
      host.root.classList.add("is-detaching");
      setDragGhostDetach(state, true);
      stopAutoScroll();
      trimVisuals();
      return;
    }

    const geometry = host.getGeometry();
    const docNow = host.getDoc();

    if (target.kind === "strip") {
      if (target.singleBar) {
        const rootPipeId = target.rootPipeId ?? target.parentId;
        const rootPipeEl = host.getNodeElement(rootPipeId);
        const stripEl = rootPipeEl?.querySelector<HTMLElement>(":scope > .nl-pipe-strip") ?? null;
        const tabs = stripEl?.querySelector<HTMLElement>(".nl-single-tabs-track") ?? null;
        if (!stripEl || !tabs) return;
        highlightDrag(state, stripEl, "strip");
        keepLine = true;
        const line = ensureDragDropLine(state, tabs);
        positionSingleBarDropLine(line, tabs, target, docNow);
        line.dataset.dropKind = "strip";
        line.dataset.dropPipeId = target.parentId;
        line.dataset.dropIndex = String(target.index);
        if (target.anchorId) line.dataset.dropAnchorId = target.anchorId;
        else delete line.dataset.dropAnchorId;
        if (target.after !== undefined) line.dataset.dropAfter = target.after ? "true" : "false";
        else delete line.dataset.dropAfter;
        trimVisuals();
        autoScrollInto([tabs]);
        return;
      }
      const pipeEl = host.getNodeElement(target.parentId);
      const stripEl = pipeEl?.querySelector<HTMLElement>(":scope > .nl-pipe-strip") ?? null;
      const tabs = stripEl?.querySelector<HTMLElement>(".nl-pipe-strip-tabs") ?? null;
      if (!stripEl || !tabs) return;
      highlightDrag(state, stripEl, "strip");
      keepLine = true;
      const line = ensureDragDropLine(state, tabs);
      positionDragDropLine(line, tabs, target.index, state.nodeId);
      line.dataset.dropKind = "strip";
      line.dataset.dropPipeId = target.parentId;
      line.dataset.dropIndex = String(target.index);
      trimVisuals();
      autoScrollInto([tabs, host.getScrollElement(target.parentId)]);
      return;
    }

    if (target.kind === "pipe") {
      const box = geometry.byId.get(target.parentId);
      const pipeEl = host.getNodeElement(target.parentId);
      const track = pipeEl?.querySelector<HTMLElement>(".nl-pipe-track") ?? null;
      if (!box || !pipeEl || !track) return;
      highlightDrag(state, pipeEl, "pipe");
      keepIndicator = true;
      const indicator = ensureDragIndicator(state, track);
      placePipeIndicator(indicator, box, target.index, state.nodeId, geometry);
      indicator.dataset.dropKind = "pipe";
      indicator.dataset.dropPipeId = target.parentId;
      indicator.dataset.dropIndex = String(target.index);
      indicator.dataset.dropMode = state.isPipe ? "pipe" : "pane";
      // An edge insertion line under the pointer (e.g. splitter hit band) is
      // already precise; only add a text hint when the target is background /
      // empty/gap space away from an edge.
      const underPointer = doc.elementFromPoint(pointerX, pointerY);
      if (underPointer?.closest(".nl-splitter")) {
        keepHint = false;
      } else {
        keepHint = true;
        showPipeDragHint(state, target.parentId, docNow, pointerX, pointerY);
      }
      trimVisuals();
      autoScrollInto([
        host.getScrollElement(target.parentId),
        ...(state.isPipe ? [] : host.getParentScrollChain(state.nodeId)),
      ]);
      return;
    }

    if (target.mode === "move") {
      // Move/reorder/hoist uses the destination pipe's own edge insertion line.
      const destBox = geometry.byId.get(target.parentId);
      const pipeEl = host.getNodeElement(target.parentId);
      const track = pipeEl?.querySelector<HTMLElement>(".nl-pipe-track") ?? null;
      if (!destBox || !pipeEl || !track) return;
      highlightDrag(state, pipeEl, target.hoist ? "hoist" : "move");
      keepIndicator = true;
      const indicator = ensureDragIndicator(state, track);
      placePipeIndicator(indicator, destBox, target.index, state.nodeId, geometry);
      indicator.dataset.dropKind = target.hoist ? "pane-hoist" : "pane-move";
      indicator.dataset.dropPipeId = target.parentId;
      indicator.dataset.dropIndex = String(target.index);
      indicator.dataset.dropTargetPaneId = target.targetPaneId;
      indicator.dataset.dropMode = target.mode;
      trimVisuals();
      autoScrollInto([
        host.getScrollElement(target.parentId),
        ...(state.isPipe ? [] : host.getParentScrollChain(state.nodeId)),
      ]);
      return;
    }

    const targetPosition = findNodePosition(docNow, target.targetPaneId);
    const visualParentId = targetPosition?.parentId ?? target.parentId;
    const visualParentBox = geometry.byId.get(visualParentId);
    const targetPaneBox = geometry.byId.get(target.targetPaneId);
    const pipeEl = host.getNodeElement(visualParentId);
    const track = pipeEl?.querySelector<HTMLElement>(".nl-pipe-track") ?? null;
    if (!visualParentBox || !targetPaneBox || !pipeEl || !track) return;
    highlightDrag(state, pipeEl, "group");
    keepIndicator = true;
    keepHint = true;
    const indicator = ensureDragIndicator(state, track);
    placePaneZoneIndicator(indicator, visualParentBox, targetPaneBox, target);
    indicator.dataset.dropKind = "pane-group";
    indicator.dataset.dropPipeId = visualParentId;
    indicator.dataset.dropIndex = String(target.index);
    indicator.dataset.dropTargetPaneId = target.targetPaneId;
    indicator.dataset.dropMode = target.mode;
    showDragHint(state, target, docNow, pointerX, pointerY);
    trimVisuals();
    autoScrollInto([
      host.getScrollElement(visualParentId),
      ...(state.isPipe ? [] : host.getParentScrollChain(state.nodeId)),
    ]);
  }

  function makeFreshPipe(docNow: LayoutDoc, flowAxis: "x" | "y"): Pipe {
    let id = "";
    do {
      id = `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    } while (docNow.nodes[id]);
    return { kind: "pipe", id, flowAxis, children: [] };
  }

  function detachPaneIntoNewPipe(paneId: PaneId): boolean {
    const docNow = host.getDoc();
    const panePos = findNodePosition(docNow, paneId);
    if (!panePos) return false;
    const sourcePipe = docNow.nodes[panePos.parentId];
    if (!sourcePipe || sourcePipe.kind !== "pipe") return false;
    const sourcePos = findNodePosition(docNow, sourcePipe.id);
    let parentId: NodeId;
    let index: number;
    if (sourcePos) {
      parentId = sourcePos.parentId;
      index = sourcePos.index + (sourcePipe.children.length > 1 ? 1 : 0);
    } else if (isRootPipe(docNow, sourcePipe.id)) {
      parentId = sourcePipe.id;
      index = panePos.index;
    } else {
      return false;
    }
    const pipe = makeFreshPipe(docNow, sourcePipe.flowAxis);
    if (sourcePipe.color) pipe.color = sourcePipe.color;
    const paneNode = docNow.nodes[paneId];
    const paneBox = host.getGeometry().byId.get(paneId);
    const paneSize =
      !paneNode || paneNode.kind !== "pane" || paneNode.size !== undefined || paneBox === undefined
        ? undefined
        : sourcePipe.flowAxis === "x"
          ? paneBox.width
          : paneBox.height;
    host.emit({
      type: "wrap-pane",
      paneId,
      pipe,
      parentId,
      index,
      ...(paneSize !== undefined ? { paneSize } : {}),
    });
    return true;
  }

  function activateAfterDrag(paneId: PaneId): void {
    host.activate(paneId, {
      by: "drag",
      camera: "nearest",
      focusDom: false,
      emitCommand: false,
    });
  }

  function finishDrag(commit: boolean): void {
    const state = drag;
    if (!state) return;
    drag = null;
    if (state.longPressTimer !== null) {
      win.clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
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
    state.ghost?.remove();
    removeDragDropLine(state);
    removeDragIndicator(state);
    hideDragHint(state);
    state.highlighted?.classList.remove("is-drop-target");
    host.root.classList.remove("is-detaching");
    state.grabEl.classList.remove("is-drag-source");
    host.setDragging(false);
    if (!state.started) return;
    if (state.source !== "pane") suppressNextClick();
    if (!commit || !state.target) return;
    const target = state.target;
    if (target.kind === "detach") {
      const popout = resolveDragOutPopout(host.getDoc());
      if (popout !== "none") {
        const handled = config.onDragOut?.({
          nodeId: state.nodeId,
          isPipe: state.isPipe,
          sourcePipeId: state.sourcePipeId,
          popout,
        });
        if (handled === true) return;
      }
      if (state.isPipe) {
        const docNow = host.getDoc();
        const geometry = host.getGeometry();
        const layerGeo = geometry.layers.find((layer) =>
          layer.boxes.some((box) => box.id === state.nodeId),
        );
        const rootId = layerGeo?.root.id;
        if (!rootId || rootId === state.nodeId || rootId === state.sourcePipeId) return;
        const root = docNow.nodes[rootId];
        if (!root || root.kind !== "pipe") return;
        const parentPos = findNodePosition(docNow, state.sourcePipeId);
        const index =
          parentPos && parentPos.parentId === rootId ? parentPos.index + 1 : root.children.length;
        host.emit({ type: "move-pipe", pipeId: state.nodeId, parentId: rootId, index });
        return;
      }
      if (detachPaneIntoNewPipe(state.nodeId)) activateAfterDrag(state.nodeId);
      return;
    }
    if (target.kind === "pane" && target.mode === "group") {
      const docNow = host.getDoc();
      const geometry = host.getGeometry();
      const vertical = target.direction === "top" || target.direction === "bottom";
      const flowAxis = vertical ? "y" : "x";
      const draggedFirst = target.direction === "top" || target.direction === "left";
      const paneIds = draggedFirst
        ? [state.nodeId, target.targetPaneId]
        : [target.targetPaneId, state.nodeId];
      const paneSizes: Record<PaneId, Size> = {};
      for (const paneId of paneIds) {
        const position = findNodePosition(docNow, paneId);
        const source = position ? docNow.nodes[position.parentId] : undefined;
        const paneNode = docNow.nodes[paneId];
        if (!source || source.kind !== "pipe" || source.flowAxis !== flowAxis) continue;
        if (!paneNode || paneNode.kind !== "pane" || paneNode.size !== undefined) continue;
        const box = geometry.byId.get(paneId);
        if (!box) continue;
        const extent = flowAxis === "x" ? box.width : box.height;
        if (Number.isFinite(extent) && extent >= 0) paneSizes[paneId] = extent;
      }
      host.emit({
        type: "group-panes",
        paneIds,
        pipe: makeFreshPipe(docNow, flowAxis),
        parentId: target.parentId,
        index: target.index,
        anchorPaneId: target.targetPaneId,
        ...(Object.keys(paneSizes).length > 0 ? { paneSizes } : {}),
      });
      return;
    }
    if (state.isPipe) {
      const sourcePos = findNodePosition(host.getDoc(), state.nodeId);
      if (sourcePos?.parentId === target.parentId && sourcePos.index === target.index) {
        return;
      }
      host.emit({
        type: "move-pipe",
        pipeId: state.nodeId,
        parentId: target.parentId,
        index: target.index,
      });
      return;
    }
    const sourcePos = findNodePosition(host.getDoc(), state.nodeId);
    if (sourcePos?.parentId === target.parentId && sourcePos.index === target.index) {
      activateAfterDrag(state.nodeId);
      return;
    }
    host.emit({
      type: "move-pane",
      paneId: state.nodeId,
      parentId: target.parentId,
      index: target.index,
    });
    activateAfterDrag(state.nodeId);
  }

  // --- resize -------------------------------------------------------------

  function beginResize(event: PointerEvent, splitter: HTMLElement): void {
    const nodeId = splitter.dataset.nodeId;
    const axis = splitter.dataset.axis === "y" ? "y" : "x";
    if (!nodeId) return;
    const geometry = host.getGeometry();
    const box = geometry.byId.get(nodeId);
    if (!box?.parentId) return;
    const parentBox = geometry.byId.get(box.parentId);
    if (!parentBox || parentBox.kind !== "pipe") return;
    const index = parentBox.childIds.indexOf(nodeId);
    const trailing = splitter.dataset.trailing === "true";
    const nextId = !trailing && index >= 0 ? parentBox.childIds[index + 1] : undefined;
    const nextBox = nextId ? geometry.byId.get(nextId) : undefined;
    if (!trailing && !nextBox) return;
    const startExtent = axis === "x" ? box.width : box.height;
    const nextStartExtent = nextBox ? (axis === "x" ? nextBox.width : nextBox.height) : 0;
    const docNow = host.getDoc();
    const mode = trailing ? "extend" : resolveResizeMode(docNow);
    event.preventDefault();
    event.stopPropagation();
    const state: ResizeState = {
      pointerId: event.pointerId,
      pointerType: event.pointerType || "mouse",
      nodeId,
      nextNodeId: nextBox?.id ?? null,
      parentPipeId: parentBox.id,
      axis,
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
    if (resize.mode === "resize" && resize.nextNodeId) {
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
      if (state.mode === "resize" && state.nextNodeId) {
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
    // extend ↔ resize directly on the owning pipe. No prior click/activation
    // is needed; trailing edges are extend-only and do not toggle.
    if (
      performance.now() - state.startedAt >= longPressMsFor("splitter") &&
      state.nextNodeId !== null
    ) {
      const current = host.getDoc();
      host.emit({
        type: "set-resize-mode",
        mode: resolveResizeMode(current) === "resize" ? "extend" : "resize",
      });
      finishHighlight();
    }
  }

  // --- pointer lifecycle --------------------------------------------------

  const onPointerUp = (event: PointerEvent): void => {
    const activeDrag = drag && event.pointerId === drag.pointerId ? drag : null;
    const activeResize = resize && event.pointerId === resize.pointerId ? resize : null;
    const activeCorner =
      cornerResize && event.pointerId === cornerResize.pointerId ? cornerResize : null;
    const activeSwipe = stripSwipe && event.pointerId === stripSwipe.pointerId ? stripSwipe : null;
    const longPressToggle = Boolean(
      activeResize &&
        !activeResize.moved &&
        activeResize.nextNodeId !== null &&
        performance.now() - activeResize.startedAt >= longPressMsFor("splitter"),
    );
    // Long-press a pipe chip / group header (or pipe label) without moving to
    // enter its settings panel. Works for mouse (no pre-drag) and touch/pen
    // after the long-press drag timer: moving after the timer still drags.
    const pipeLongPress = Boolean(
      activeDrag &&
        activeDrag.isPipe &&
        !activeDrag.movedAfterDragStart &&
        (!activeDrag.started || activeDrag.longPressDragStarted) &&
        performance.now() - activeDrag.startedAt >= longPressMsFor("chip"),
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
    if (drag && event.pointerId === drag.pointerId && event.target === drag.grabEl) {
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
        "input, textarea, select, button, a[href], [contenteditable], [data-no-drag], iframe, .nl-pane.is-exclusive, .nl-pipe-settings, .nl-pipe-strip, .nl-shell-editor, .cm-editor, .cm-tooltip",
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
    if (event.ctrlKey) return; // pinch-zoom, not strip scroll
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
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
    const limitsA = nodeSizeLimits(node, axis, bounds);
    const step = Math.max(1, config.resizeStep ?? 16);
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? step
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -step
          : 0;
    let desired =
      event.key === "Home" ? limitsA.min : event.key === "End" ? limitsA.max : current + delta;
    const nextId =
      splitter.dataset.resizeMode === "resize" && splitter.dataset.trailing !== "true"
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
    if (event.key === "Escape") {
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
    if (!keyboardEnabled) return;
    if (!event.altKey && !event.ctrlKey && !event.metaKey) {
      if (handleSplitterKeyboard(event)) return;
    }
    if (isInteractiveTarget(event.target)) return;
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
    if (active && host.isPaneExclusive(active)) return;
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
      lastLayoutDoubleClick = null;
      return;
    }
    if (wasGesture || event.button !== 0) {
      lastLayoutDoubleClick = null;
      return;
    }
    const key = doubleClickRegionKey(target);
    if (!key) {
      lastLayoutDoubleClick = null;
      return;
    }
    const now = performance.now();
    const interval = resolveDoubleClickInterval(host.getDoc());
    const previous = lastLayoutDoubleClick;
    if (
      previous &&
      previous.key === key &&
      now - previous.time <= interval &&
      Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 12
    ) {
      lastLayoutDoubleClick = null;
      // Let the second click's own click handler run first (matching native
      // dblclick ordering: click, click, dblclick) before applying the double
      // click action.
      const targetEvent = event;
      win.setTimeout(() => {
        onDoubleClick(targetEvent);
      }, 0);
    } else {
      lastLayoutDoubleClick = { key, time: now, x: event.clientX, y: event.clientY };
    }
  }

  const onDoubleClick = (event: Event): void => {
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const splitter = target.closest<HTMLElement>(".nl-splitter");
    if (splitter) {
      event.preventDefault();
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
      if (node.size === "fit") {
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
        host.emit({ type: "set-node-size", nodeId, size: targetSize });
      } else {
        host.emit({ type: "set-node-size", nodeId, size: "fit" });
      }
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
    if (!threeFingerScroll) return;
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
    if (threeFinger && event.touches.length < 3) threeFinger = null;
  };

  // --- wiring -------------------------------------------------------------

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
  win.addEventListener("blur", onWindowBlur);

  function onWindowBlur(): void {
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
      return Boolean(drag?.started);
    },
    get resizing() {
      return resize !== null || cornerResize !== null;
    },
    cancel() {
      const had = Boolean(drag || resize || cornerResize);
      finishDrag(false);
      finishResize(false);
      finishCornerResize(false);
      stripSwipe = null;
      return had;
    },
    destroy() {
      finishDrag(false);
      finishResize(false);
      finishCornerResize(false);
      setCornerCursor(null);
      stripSwipe = null;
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
      win.removeEventListener("blur", onWindowBlur);
    },
    setDragPreview(mode) {
      dragPreview = mode;
    },
  };
}

/** Exported for tests / hosts that mirror the drop logic. */
export type { DropTarget, NodeBox };
