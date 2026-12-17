/**
 * Pointer and keyboard interaction for the v3 renderer.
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
  moveCommandFor,
  movePipeCommandFor,
  neighborPane,
  nodeSizeLimits,
  resizeCommandFor,
  type CommandBounds,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutGeometry,
  type NodeBox,
  type NodeId,
  type PaneId,
  type Pipe,
  type Size,
  resolvePipeTraits,
} from "@niri-layout/core";
import type { ActivateOptions } from "./activation.ts";
import { createFrameScheduler, type FrameScheduler } from "./resize.ts";
import { createAutoScroller, type AutoScroller } from "./scroll.ts";
import { isInteractiveTarget, px, setTranslate, stripAxis } from "./dom.ts";
import { defaultLayoutI18n, translatorFor, type LayoutI18n } from "./i18n.ts";

export interface InteractionHost {
  readonly root: HTMLElement;
  getDoc(): LayoutDoc;
  getGeometry(): LayoutGeometry;
  getBounds(): CommandBounds;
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
  previewSizes(entries: ReadonlyArray<{ nodeId: NodeId; size: number }> | null): void;
  addPaneToPipe(pipeId: NodeId): void;
  /** Group strip name tab (`pipeName`) was activated. */
  pipeLabelClick(pipeId: NodeId): void;
  /** Open / close the built-in pipe manager tab (null closes it). */
  setPipeManager(pipeId: NodeId | null): void;
  /** Double-click title: toggle the default fill overlay (full niri); root pipe requests native fullscreen. */
  activateDefaultFill(nodeId: NodeId): void;
  /** Exit the fill overlay if active; returns whether it exited. */
  exitFill(): boolean;
  /** Collapse the temporary in-layout Expand state; returns whether it did. */
  collapseExpanded(): boolean;
  clampSize(value: number): number;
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
  /** Touch/pen long-press delay (ms) before a strip chip starts dragging. Default 320. */
  chipLongPressMs?: number;
  /** Hold delay (ms) on a splitter to toggle the pipe flow on release. Default 500. */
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
      kind: "pane";
      mode: "move" | "group";
      parentId: NodeId;
      index: number;
      targetPaneId: PaneId;
      direction: PaneDropDirection;
      zone: PaneDropZone;
      hoist: boolean;
    };

interface DragState {
  pointerId: number;
  paneId: PaneId;
  grabEl: HTMLElement;
  startClientX: number;
  startClientY: number;
  started: boolean;
  ghost: HTMLElement | null;
  ghostOffsetX: number;
  ghostOffsetY: number;
  indicator: HTMLElement | null;
  indicatorParent: HTMLElement | null;
  highlighted: HTMLElement | null;
  hint: HTMLElement | null;
  target: DropTarget | null;
  lastClientX: number;
  lastClientY: number;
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
  /** Any movement at all cancels the click arm/toggle (even below resize threshold). */
  clickMoved: boolean;
  /** Whether this edge was already armed when the gesture started. */
  wasActive: boolean;
  startedAt: number;
  scroller: HTMLElement | null;
  lastClientX: number;
  lastClientY: number;
}

type ChipTarget =
  | { kind: "pipe"; parentId: NodeId; index: number }
  | { kind: "detach" };

type ChipMode = "mouse" | "pending" | "scroll" | "ignore" | "drag";

interface ChipDragState {
  pointerId: number;
  pointerType: string;
  grabEl: HTMLElement;
  chipLabel: string;
  sourcePipeId: NodeId;
  nodeId: NodeId;
  isPipe: boolean;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  lastClientY: number;
  started: boolean;
  mode: ChipMode;
  dragEnabled: boolean;
  scrollEl: HTMLElement | null;
  scrollAxis: "x" | "y";
  startScroll: number;
  longPressTimer: number | null;
  ghost: HTMLElement | null;
  ghostOffsetX: number;
  ghostOffsetY: number;
  dropLine: HTMLElement | null;
  dropLineParent: HTMLElement | null;
  indicator: HTMLElement | null;
  indicatorParent: HTMLElement | null;
  highlighted: HTMLElement | null;
  target: ChipTarget | null;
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
  const longPressMs = Math.max(120, config.chipLongPressMs ?? 320);
  const splitterLongPressMs = Math.max(200, config.splitterLongPressMs ?? 500);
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

  let drag: DragState | null = null;
  let resize: ResizeState | null = null;
  let chipDrag: ChipDragState | null = null;
  let stripSwipe: StripSwipeState | null = null;
  let suppressClick = false;
  let suppressTimer: number | null = null;
  let frameQueued = false;
  let hoveredEdge: HTMLElement | null = null;
  let activeEdge: HTMLElement | null = null;
  let edgeHighlightOverlays: HTMLElement[] = [];
  let threeFinger: {
    lastX: number;
    lastY: number;
    scroller: HTMLElement;
    axis: "x" | "y";
  } | null = null;

  // --- drag preview helpers ------------------------------------------------
  // The preview lives on <body> (never clipped by the layout root). For the
  // whole-DOM preview we wrap the clone in an .nl-root shell and copy the
  // host's resolved CSS variables so all layout/theme/density styles still apply.
  function copyRootVars(target: HTMLElement): void {
    if (!win.getComputedStyle) return;
    const computed = win.getComputedStyle(host.root);
    for (let index = 0; index < computed.length; index += 1) {
      const prop = computed[index]!;
      if (!prop.startsWith("--layout-") && !prop.startsWith("--_nl-")) continue;
      target.style.setProperty(prop, computed.getPropertyValue(prop));
    }
  }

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
    variant: "pane" | "chip",
  ): { ghost: HTMLElement; offsetX: number; offsetY: number } {
    const useElement = dragPreview === "element" && sourceEl;
    if (!useElement) {
      const ghost = doc.createElement("div");
      ghost.className = variant === "chip" ? "nl-drag-ghost is-chip" : "nl-drag-ghost";
      ghost.textContent = label;
      doc.body.appendChild(ghost);
      return {
        ghost,
        offsetX: variant === "chip" ? 34 : 24,
        offsetY: variant === "chip" ? 14 : 16,
      };
    }
    const source = sourceEl!;
    const rect = source.getBoundingClientRect();
    const ghost = doc.createElement("div");
    ghost.className = "nl-drag-ghost is-element nl-root";
    if (host.root.dataset.theme) ghost.dataset.theme = host.root.dataset.theme;
    if (host.root.dataset.density) ghost.dataset.density = host.root.dataset.density;
    if (host.root.dataset.splitters) ghost.dataset.splitters = host.root.dataset.splitters;
    copyRootVars(ghost);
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
      else if (chipDrag?.started) updateChipDrag(chipDrag);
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
      scroller.update(drag?.lastClientX ?? resize?.lastClientX ?? chipDrag?.lastClientX ?? 0, drag?.lastClientY ?? resize?.lastClientY ?? chipDrag?.lastClientY ?? 0);
    }
  }

  function stopAutoScroll(): void {
    for (const scroller of scrollers.values()) scroller.stop();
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

  function setActiveEdge(edge: HTMLElement | null): void {
    if (activeEdge && activeEdge !== edge) activeEdge.classList.remove("is-edge-armed");
    activeEdge = edge;
    if (activeEdge) activeEdge.classList.add("is-edge-armed");
  }

  function clearActiveEdge(): void {
    setActiveEdge(null);
  }

  function clearEdgeHighlight(): void {
    for (const overlay of edgeHighlightOverlays) overlay.remove();
    edgeHighlightOverlays = [];
    host.root.classList.remove("is-edge-active");
    delete host.root.dataset.edgeMode;
  }

  /**
   * Highlight the region that an edge drag would resize.
   * - Active pane always shows a thick solid accent outer border (CSS).
   * - `extend`: if the active pane is inside the adjusted node, its active
   *   border is the highlight (whole pipe gets a solid bbox when node is a
   *   pipe). Otherwise a dashed gradient fades in toward the active panes
   *   side (0–50% transparent, fading to 33% at 100%, endpoints 33% dashed).
   * - `resize` with next sibling: the peer node gets a dashed rounded bbox;
   *   the node containing the active pane keeps solid border (active pane
   *   border, or a solid bbox when that node is a whole pipe).
   */
  function applyEdgeHighlight(): void {
    clearEdgeHighlight();
    if (activeEdge && !activeEdge.isConnected) {
      activeEdge.classList.remove("is-edge-armed");
      activeEdge = null;
    }
    if (hoveredEdge && !hoveredEdge.isConnected) hoveredEdge = null;
    const edge = resize?.grabEl ?? hoveredEdge ?? activeEdge;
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
    const index = parentBox.children.findIndex((child) => child.id === nodeId);
    if (index < 0) return;
    const nextBox = parentBox.children[index + 1];
    const docNow = host.getDoc();
    const mode = resolvePipeTraits(docNow, parentBox.id).resizeMode;
    const activePaneId = activeLayer(docNow)?.activePaneId ?? null;
    const containsActive = (id: NodeId): boolean =>
      activePaneId !== null && isAncestor(docNow, id, activePaneId);
    const track = edge.parentElement;
    if (!track) return;

    const placeOverlay = (
      className: string,
      target: { x: number; y: number; width: number; height: number },
      data: Record<string, string> = {},
    ): HTMLElement => {
      const overlay = doc.createElement("div");
      overlay.className = className;
      overlay.setAttribute("aria-hidden", "true");
      for (const [key, value] of Object.entries(data)) overlay.dataset[key] = value;
      overlay.style.left = px(target.x - parentBox.inner.x);
      overlay.style.top = px(target.y - parentBox.inner.y);
      overlay.style.width = px(target.width);
      overlay.style.height = px(target.height);
      track.appendChild(overlay);
      edgeHighlightOverlays.push(overlay);
      return overlay;
    };

    if (mode === "resize" && nextBox) {
      const beforeActive = containsActive(nodeId);
      const afterActive = containsActive(nextBox.id);
      // Active pane border itself is the solid segment; only whole pipes or
      // non-active peers need extra overlays.
      if (beforeActive) {
        if (box.kind === "pipe") {
          placeOverlay("nl-resize-bbox is-active", box, { kind: "pipes", axis, role: "active" });
        }
      } else {
        placeOverlay("nl-resize-bbox is-peer", box, {
          kind: box.kind === "pipe" ? "pipes" : "panes",
          axis,
          role: "peer",
        });
      }
      if (afterActive) {
        if (nextBox.kind === "pipe") {
          placeOverlay("nl-resize-bbox is-active", nextBox, {
            kind: "pipes",
            axis,
            role: "active",
          });
        }
      } else {
        placeOverlay("nl-resize-bbox is-peer", nextBox, {
          kind: nextBox.kind === "pipe" ? "pipes" : "panes",
          axis,
          role: "peer",
        });
      }
    } else {
      // extend (and singleton trailing resize): always adjusts the previous node.
      const activeInside = containsActive(nodeId);
      if (activeInside) {
        if (box.kind === "pipe") {
          placeOverlay("nl-resize-bbox is-active", box, {
            kind: "pipes",
            axis,
            role: "active",
          });
        }
      } else {
        let dir: "right" | "left" | "down" | "up";
        const activeBox = activePaneId ? geometry.byId.get(activePaneId) : null;
        if (activeBox) {
          const acx = activeBox.x + activeBox.width / 2;
          const acy = activeBox.y + activeBox.height / 2;
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          if (Math.abs(acx - cx) >= Math.abs(acy - cy)) dir = acx < cx ? "left" : "right";
          else dir = acy < cy ? "up" : "down";
        } else {
          dir = axis === "x" ? "right" : "down";
        }
        const fade = placeOverlay("nl-resize-fade", box, {
          dir,
          kind: box.kind === "pipe" ? "pipes" : "panes",
          axis,
        });
        for (const line of ["top", "right", "bottom", "left"] as const) {
          const span = doc.createElement("span");
          span.className = `nl-fade-line is-${line}`;
          fade.appendChild(span);
        }
      }
    }
    host.root.classList.add("is-edge-active");
    host.root.dataset.edgeMode = mode;
  }

  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!activeEdge) return;
    const target = event.target as Element | null;
    if (target instanceof Element && target.closest(".nl-splitter")) return;
    clearActiveEdge();
    applyEdgeHighlight();
  };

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
    host.activate(paneId, { by: "wheel", camera: "nearest", closeManager: true });
    return true;
  }

  function closeStripTab(childId: NodeId): void {
    const docNow = host.getDoc();
    const node = docNow.nodes[childId];
    if (!node) return;
    if (node.kind === "pane") host.emit({ type: "remove-pane", paneId: childId });
    else host.emit({ type: "remove-pipe", pipeId: childId });
  }

  // --- pointer down -------------------------------------------------------

  const onPointerDown = (event: PointerEvent): void => {
    const earlyTarget = event.target as Element | null;
    if (earlyTarget instanceof Element && event.button === 1) {
      if (middleClickClose) {
        const chip = earlyTarget.closest<HTMLElement>(CHIPS);
        if (chip && !chip.classList.contains("is-manager-tab") && chip.dataset.childId) {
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

    // pipeName is both a tab (click → manager) and a drag handle (move pipe).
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
        chipDrag = {
          pointerId: event.pointerId,
          pointerType,
          grabEl: labelEl,
          chipLabel: pipe.label ?? pipe.id,
          sourcePipeId: position.parentId,
          nodeId: pipeId,
          isPipe: true,
          startClientX: event.clientX,
          startClientY: event.clientY,
          lastClientX: event.clientX,
          lastClientY: event.clientY,
          started: false,
          mode: pointerType === "mouse" ? "mouse" : "pending",
          dragEnabled,
          scrollEl: null,
          scrollAxis: "x",
          startScroll: 0,
          longPressTimer: null,
          ghost: null,
          ghostOffsetX: 34,
          ghostOffsetY: 14,
          dropLine: null,
          dropLineParent: null,
          indicator: null,
          indicatorParent: null,
          highlighted: null,
          target: null,
        };
        if (pointerType !== "mouse") {
          chipDrag.longPressTimer = win.setTimeout(() => {
            const state = chipDrag;
            if (!state || state.started || state.mode !== "pending") return;
            state.longPressTimer = null;
            if (!state.dragEnabled) {
              state.mode = "ignore";
              return;
            }
            beginChipDrag(state);
          }, longPressMs);
        }
      }
      return;
    }

    // Strip gestures: chip drag/scroll, background swipe, label/+ buttons.
    const chip = target.closest<HTMLElement>(CHIPS);
    if (chip) {
      suppressClick = false;
      // Embedded manager tabs are runtime/保护 tabs, never draggable doc chips.
      if (chip.closest(".nl-pipe-manager")) return;
      const pipeId = chip.dataset.pipeId;
      const childId = chip.dataset.childId;
      if (!pipeId || !childId) return;
      const tabs = chip.closest<HTMLElement>(".nl-pipe-strip-tabs");
      const pointerType = event.pointerType || "mouse";
      const node = host.getDoc().nodes[childId];
      const scrollAxis = stripScrollAxis(tabs);
      chipDrag = {
        pointerId: event.pointerId,
        pointerType,
        grabEl: chip,
        chipLabel: chip.textContent ?? childId,
        sourcePipeId: pipeId,
        nodeId: childId,
        isPipe: node?.kind === "pipe",
        startClientX: event.clientX,
        startClientY: event.clientY,
        lastClientX: event.clientX,
        lastClientY: event.clientY,
        started: false,
        mode: pointerType === "mouse" ? "mouse" : "pending",
        dragEnabled,
        scrollEl: tabs,
        scrollAxis,
        startScroll: tabs ? (scrollAxis === "x" ? tabs.scrollLeft : tabs.scrollTop) : 0,
        longPressTimer: null,
        ghost: null,
        ghostOffsetX: 34,
        ghostOffsetY: 14,
        dropLine: null,
        dropLineParent: null,
        indicator: null,
        indicatorParent: null,
        highlighted: null,
        target: null,
      };
      if (pointerType !== "mouse") {
        chipDrag.longPressTimer = win.setTimeout(() => {
          const state = chipDrag;
          if (!state || state.started || state.mode !== "pending") return;
          state.longPressTimer = null;
          if (!state.dragEnabled) {
            state.mode = "ignore";
            return;
          }
          beginChipDrag(state);
        }, longPressMs);
      }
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

    drag = {
      pointerId: event.pointerId,
      paneId,
      grabEl: paneEl,
      startClientX: event.clientX,
      startClientY: event.clientY,
      started: false,
      ghost: null,
      ghostOffsetX: 24,
      ghostOffsetY: 16,
      indicator: null,
      indicatorParent: null,
      highlighted: null,
      hint: null,
      target: null,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      hoist: false,
    };
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (chipDrag && event.pointerId === chipDrag.pointerId) {
      onChipPointerMove(event);
      return;
    }
    if (stripSwipe && event.pointerId === stripSwipe.pointerId) {
      const delta =
        stripSwipe.axis === "x"
          ? event.clientX - stripSwipe.startClientX
          : event.clientY - stripSwipe.startClientY;
      if (Math.abs(delta) > 4) {
        stripSwipe.moved = true;
        if (stripSwipe.axis === "x") {
          stripSwipe.scroller.scrollLeft = stripSwipe.startScroll - delta;
        } else {
          stripSwipe.scroller.scrollTop = stripSwipe.startScroll - delta;
        }
        event.preventDefault();
      }
      return;
    }
    if (drag && event.pointerId === drag.pointerId) {
      drag.lastClientX = event.clientX;
      drag.lastClientY = event.clientY;
      drag.hoist = event.shiftKey;
      if (!drag.started) {
        if (Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < threshold) return;
        beginDrag();
      }
      event.preventDefault();
      scheduleFrame();
      return;
    }
    if (resize && event.pointerId === resize.pointerId) {
      onResizePointerMove(event);
    }
  };

  // --- pane drag ----------------------------------------------------------

  function beginDrag(): void {
    if (!drag) return;
    drag.started = true;
    try {
      drag.grabEl.setPointerCapture(drag.pointerId);
    } catch {
      // capture is best effort; window listeners still finish the gesture
    }
    const pane = host.getDoc().nodes[drag.paneId];
    const label = pane && pane.kind === "pane" ? (pane.title ?? pane.id) : drag.paneId;
    const preview = createElementGhost(
      host.getPaneElement(drag.paneId) ?? drag.grabEl,
      label,
      drag.startClientX,
      drag.startClientY,
      "pane",
    );
    drag.ghost = preview.ghost;
    drag.ghostOffsetX = preview.offsetX;
    drag.ghostOffsetY = preview.offsetY;
    drag.grabEl.classList.add("is-drag-source");
    host.setDragging(true);
    updateDrag();
  }

  function updateDrag(): void {
    if (!drag?.started) return;
    const pointerX = drag.lastClientX;
    const pointerY = drag.lastClientY;
    positionGhost(drag.ghost, drag.ghostOffsetX, drag.ghostOffsetY, pointerX, pointerY);

    const target = resolveTarget(pointerX, pointerY, drag.paneId, drag.hoist);
    drag.target = target;
    const geometry = host.getGeometry();
    const docNow = host.getDoc();

    if (!target) {
      hideIndicator();
      hideHint();
      highlight(null);
      stopAutoScroll();
      return;
    }

    if (target.kind === "pane") {
      if (target.mode === "move") {
        // Reorder/join/hoist has no extra pane overlay or hint: reuse the
        // existing pipe insertion line at the target edge slot.
        const destBox = geometry.byId.get(target.parentId);
        const pipeEl = host.getNodeElement(target.parentId);
        const track = pipeEl?.querySelector<HTMLElement>(".nl-pipe-track") ?? null;
        if (!destBox || !track) {
          hideIndicator();
          hideHint();
          return;
        }
        highlight(pipeEl);
        const indicator = ensureIndicator(track);
        placePipeIndicator(indicator, destBox, target.index, drag.paneId, geometry);
        hideHint();
        autoScrollInto([
          host.getScrollElement(target.parentId),
          ...host.getParentScrollChain(drag.paneId),
        ]);
        return;
      }
      const targetPosition = findNodePosition(docNow, target.targetPaneId);
      const visualParentId = targetPosition?.parentId ?? target.parentId;
      const visualParentBox = geometry.byId.get(visualParentId);
      const targetPaneBox = geometry.byId.get(target.targetPaneId);
      const pipeEl = host.getNodeElement(visualParentId);
      const track = pipeEl?.querySelector<HTMLElement>(".nl-pipe-track") ?? null;
      if (!visualParentBox || !targetPaneBox || !track) {
        hideIndicator();
        hideHint();
        return;
      }
      highlight(pipeEl);
      const indicator = ensureIndicator(track);
      placePaneZoneIndicator(indicator, visualParentBox, targetPaneBox, target);
      showHint(target, docNow);
      if (drag.hint) {
        // Keep the hint in the lower-left quadrant of the pointer focus.
        drag.hint.style.transform = `translate3d(${pointerX - 18}px, ${pointerY + 18}px, 0) translateX(-100%)`;
      }
      autoScrollInto([
        host.getScrollElement(visualParentId),
        ...host.getParentScrollChain(drag.paneId),
      ]);
      return;
    }

    const targetBox = geometry.byId.get(target.parentId);
    if (!targetBox) return;

    const pipeEl = host.getNodeElement(target.parentId);
    const track = pipeEl?.querySelector<HTMLElement>(".nl-pipe-track") ?? null;
    if (!track) return;
    highlight(pipeEl);

    const indicator = ensureIndicator(track);
    placePipeIndicator(indicator, targetBox, target.index, drag.paneId, geometry);
    hideHint();

    autoScrollInto([
      host.getScrollElement(target.parentId),
      ...host.getParentScrollChain(drag.paneId),
    ]);
  }

  function hideHint(): void {
    drag?.hint?.remove();
    if (drag) drag.hint = null;
  }

  function showHint(target: Extract<DropTarget, { kind: "pane" }>, docNow: LayoutDoc): void {
    if (!drag) return;
    if (!drag.hint) {
      const hint = doc.createElement("div");
      hint.className = "nl-drop-hint";
      doc.body.appendChild(hint);
      drag.hint = hint;
    }
    const hint = drag.hint;
    hint.dataset.zone = target.zone;
    hint.dataset.kind = target.hoist ? "hoist" : target.mode;
    const targetPipe = docNow.nodes[target.parentId];
    const pipeName =
      targetPipe?.kind === "pipe" ? (targetPipe.label ?? targetPipe.id) : target.parentId;
    const sourcePos = findNodePosition(docNow, drag.paneId);
    const sameParent = sourcePos?.parentId === target.parentId;
    let text: string;
    if (target.hoist) {
      text = t("dom.drop.hoist", { pipe: pipeName });
    } else if (target.mode === "group") {
      const vertical = target.direction === "top" || target.direction === "bottom";
      text = t("dom.drop.newPipe", {
        orientation: t(vertical ? "dom.drop.orientations.vertical" : "dom.drop.orientations.horizontal"),
        pipe: pipeName,
      });
    } else {
      const before = target.direction === "top" || target.direction === "left";
      const position = t(before ? "dom.drop.positions.before" : "dom.drop.positions.after");
      text = sameParent
        ? t("dom.drop.reorder", { pipe: pipeName, position })
        : t("dom.drop.join", { pipe: pipeName, position });
    }
    hint.textContent = text;
  }

  function resetIndicator(indicator: HTMLElement): void {
    indicator.className = "nl-drop-indicator";
    indicator.removeAttribute("data-direction");
    delete indicator.dataset.zone;
    delete indicator.dataset.kind;
    delete indicator.dataset.highlight;
    indicator.style.removeProperty("--nl-zone-inset");
    if (indicator.childElementCount > 0) indicator.replaceChildren();
  }

  /** Central diamond threshold in normalized pane coords (nx,ny in -1..1). */
  const PANE_DIAMOND_THRESHOLD = 0.75;

  /**
   * Two-layer bed: outer X wedges reorder/join within the target's current
   * parent pipe; the inner diamond (75% width/height, ~28% area) creates a new
   * nested pipe (orientation from the pointer's dominant axis inside the
   * diamond). Shift + diamond hoists into the nearest matching-axis ancestor.
   */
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
      for (const line of ["a", "b"] as const) {
        const diagonal = doc.createElement("span");
        diagonal.className = `nl-pane-drop-x is-${line}`;
        indicator.appendChild(diagonal);
      }
    }
    indicator.className = "nl-drop-indicator is-pane-zone";
    indicator.removeAttribute("data-axis");
    indicator.dataset.direction = target.direction;
    indicator.dataset.zone = target.zone;
    indicator.dataset.kind = target.hoist ? "hoist" : target.mode;
    // If the inner diamond and the outer X wedge in this direction resolve to
    // the same action (e.g. both group/new-pipe on a mismatched axis), the
    // whole corresponding X wedge is the visual target. When they differ (inner
    // new-pipe vs outer reorder on the parent axis), only the inner diamond kite
    // highlights; outer X is left to the pipe edge insertion line.
    const directionAxis = target.direction === "top" || target.direction === "bottom" ? "y" : "x";
    const outerAction = directionAxis === parentBox.flowAxis ? "move" : "group";
    indicator.dataset.highlight = outerAction === target.mode ? "wedge" : "kite";
    const width = Math.max(0, targetPaneBox.width);
    const height = Math.max(0, targetPaneBox.height);
    indicator.style.width = `${width}px`;
    indicator.style.height = `${height}px`;
    indicator.style.transform = `translate3d(${Math.max(0, targetPaneBox.x - parentBox.inner.x)}px, ${Math.max(0, targetPaneBox.y - parentBox.inner.y)}px, 0)`;
    const angle = (Math.atan2(height, width) * 180) / Math.PI;
    const diagonalLength = Math.hypot(width, height);
    const lines = indicator.querySelectorAll<HTMLElement>(".nl-pane-drop-x");
    if (lines[0]) {
      lines[0].style.width = `${diagonalLength}px`;
      lines[0].style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
    }
    if (lines[1]) {
      lines[1].style.width = `${diagonalLength}px`;
      lines[1].style.transform = `translate(-50%, -50%) rotate(${-angle}deg)`;
    }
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
    const children = targetBox.children.filter((child) => child.id !== draggedId);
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
    // `axis` is the pipe's flow axis, i.e. where the cut goes: a cut along x is
    // a vertical bar at `offset`, a cut along y is a horizontal bar at `offset`.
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

  function resolveTarget(
    clientX: number,
    clientY: number,
    draggedId: PaneId,
    hoist: boolean,
  ): DropTarget | null {
    const geometry = host.getGeometry();
    const docNow = host.getDoc();
    const under = doc.elementFromPoint(clientX, clientY);
    if (!(under instanceof Element)) return null;

    const pipeEl = under.closest<HTMLElement>(".nl-pipe");
    if (!pipeEl) return null;
    const pipeId = pipeEl.dataset.nodeId;
    if (!pipeId) return null;
    const box = geometry.byId.get(pipeId);
    if (!box || box.flowAxis === null) return null;

    // Two-layer pane X:
    // - inner diamond: create a new nested child pipe at target's slot
    //   (direction from pointer inside the diamond; same-axis nesting allowed);
    //   Shift hoists into nearest matching-axis ancestor when possible.
    // - outer X wedges: reorder/join before/after target in its current parent
    //   pipe (never creates a pipe, even across axes).
    const paneEl = under.closest<HTMLElement>(".nl-pane");
    if (paneEl) {
      const targetPaneId = paneEl.dataset.nodeId ?? paneEl.dataset.paneId;
      if (targetPaneId && targetPaneId !== draggedId) {
        const position = findNodePosition(docNow, targetPaneId);
        const targetPipe = docNow.nodes[pipeId];
        if (position && position.parentId === pipeId && targetPipe?.kind === "pipe") {
          const paneRect = paneEl.getBoundingClientRect();
          const { zone, direction } = dropZone(clientX, clientY, paneRect);
          const remaining = targetPipe.children.filter((childId) => childId !== draggedId);
          const targetIndex = remaining.indexOf(targetPaneId);
          if (targetIndex >= 0) {
            const after = direction === "bottom" || direction === "right";
            const axis = direction === "top" || direction === "bottom" ? "y" : "x";
            // Outer X only reorders when its direction matches the parent
            // pipe's flowAxis. A mismatched outer wedge (e.g. top/bottom on a
            // horizontal root) unions with the inner diamond to create a new
            // nested pipe — no invalid "reorder top/bottom" outcome.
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
            if (hoist) {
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
                  (childId) => childId !== draggedId,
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
            const grouped = new Set<NodeId>([draggedId, targetPaneId]);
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
    const index = dropIndexInPipe(geometry, pipeId, offset, draggedId);
    return { kind: "pipe", parentId: pipeId, index };
  }

  function ensureIndicator(track: HTMLElement): HTMLElement {
    if (!drag) throw new Error("no drag");
    if (drag.indicator && drag.indicatorParent === track) return drag.indicator;
    drag.indicator?.remove();
    const indicator = doc.createElement("div");
    indicator.className = "nl-drop-indicator";
    track.appendChild(indicator);
    drag.indicator = indicator;
    drag.indicatorParent = track;
    return indicator;
  }

  function hideIndicator(): void {
    drag?.indicator?.remove();
    if (drag) {
      drag.indicator = null;
      drag.indicatorParent = null;
    }
  }

  function highlight(element: HTMLElement | null): void {
    if (!drag) return;
    if (drag.highlighted === element) return;
    drag.highlighted?.classList.remove("is-drop-target");
    element?.classList.add("is-drop-target");
    drag.highlighted = element;
  }

  function makeFreshPipe(docNow: LayoutDoc, flowAxis: "x" | "y"): Pipe {
    let id = "";
    do {
      id = `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    } while (docNow.nodes[id]);
    // Slot size is derived by the core reducer from the anchor/source node so
    // a new column remembers the target pane's width.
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
      // The root has no parent: the fresh pipe takes the pane's slot in root.
      parentId = sourcePipe.id;
      index = panePos.index;
    } else {
      return false;
    }
    const pipe = makeFreshPipe(docNow, sourcePipe.flowAxis);
    if (sourcePipe.color) pipe.color = sourcePipe.color;
    const paneNode = docNow.nodes[paneId];
    const paneBox = host.getGeometry().byId.get(paneId);
    // Only materialize implicit/default lengths; explicit fit/fill/number
    // tokens already preserve their own semantics inside the wrapper.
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
    if (!drag) return;
    const state = drag;
    drag = null;
    scheduler.cancel();
    frameQueued = false;
    stopAutoScroll();
    try {
      if (state.grabEl.hasPointerCapture(state.pointerId)) state.grabEl.releasePointerCapture(state.pointerId);
    } catch {
      // already released
    }
    state.ghost?.remove();
    state.hint?.remove();
    state.grabEl.classList.remove("is-drag-source");
    state.indicator?.remove();
    state.highlighted?.classList.remove("is-drop-target");
    host.setDragging(false);
    if (commit && state.started && state.target) {
      const target = state.target;
      if (target.kind === "pane" && target.mode === "group") {
        const docNow = host.getDoc();
        const geometry = host.getGeometry();
        const vertical = target.direction === "top" || target.direction === "bottom";
        const flowAxis = vertical ? "y" : "x";
        const draggedFirst = target.direction === "top" || target.direction === "left";
        const paneIds = draggedFirst
          ? [state.paneId, target.targetPaneId]
          : [target.targetPaneId, state.paneId];
        // Same-axis grouping: materialize each grouped pane's current length
        // along the new pipe's flowAxis so implicit/default sizes keep their
        // width/height instead of shrinking to half of the new wrapper.
        const paneSizes: Record<PaneId, Size> = {};
        for (const paneId of paneIds) {
          const position = findNodePosition(docNow, paneId);
          const source = position ? docNow.nodes[position.parentId] : undefined;
          const paneNode = docNow.nodes[paneId];
          if (!source || source.kind !== "pipe" || source.flowAxis !== flowAxis) continue;
          // Explicit fit/fill/number tokens keep their semantics; only resolve
          // implicit/default lengths that would otherwise shrink in the wrapper.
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
      } else {
        host.emit({
          type: "move-pane",
          paneId: state.paneId,
          parentId: target.parentId,
          index: target.index,
        });
      }
      activateAfterDrag(state.paneId);
      return;
    }
    if (commit && state.started) {
      const rect = host.root.getBoundingClientRect();
      const outside =
        state.lastClientX < rect.left ||
        state.lastClientX > rect.right ||
        state.lastClientY < rect.top ||
        state.lastClientY > rect.bottom;
      if (outside && detachPaneIntoNewPipe(state.paneId)) {
        activateAfterDrag(state.paneId);
      }
    }
  }

  // --- strip chip drag ----------------------------------------------------

  function chipValidParent(docNow: LayoutDoc, pipeId: NodeId, nodeId: NodeId, isPipe: boolean): boolean {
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

  function beginChipDrag(state: ChipDragState): void {
    state.started = true;
    state.mode = "drag";
    suppressNextClick();
    try {
      state.grabEl.setPointerCapture(state.pointerId);
    } catch {
      // implicit touch capture / window listeners still work
    }
    state.grabEl.classList.add("is-drag-source");
    const preview = createElementGhost(
      host.getNodeElement(state.nodeId),
      state.chipLabel,
      state.lastClientX,
      state.lastClientY,
      "chip",
    );
    state.ghost = preview.ghost;
    state.ghostOffsetX = preview.offsetX;
    state.ghostOffsetY = preview.offsetY;
    host.setDragging(true);
    updateChipDrag(state);
  }

  function onChipPointerMove(event: PointerEvent): void {
    const state = chipDrag;
    if (!state) return;
    state.lastClientX = event.clientX;
    state.lastClientY = event.clientY;
    const dx = event.clientX - state.startClientX;
    const dy = event.clientY - state.startClientY;

    if (state.mode === "mouse") {
      if (!state.started) {
        if (Math.hypot(dx, dy) < threshold) return;
        if (!state.dragEnabled) {
          state.mode = "ignore";
          return;
        }
        beginChipDrag(state);
      }
      event.preventDefault();
      scheduleFrame();
      return;
    }

    if (state.mode === "pending") {
      if (Math.hypot(dx, dy) < 6) return;
      if (state.longPressTimer !== null) {
        win.clearTimeout(state.longPressTimer);
        state.longPressTimer = null;
      }
      suppressNextClick();
      const axisAligned =
        state.scrollAxis === "y"
          ? Math.abs(dy) > Math.abs(dx)
          : Math.abs(dx) > Math.abs(dy);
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

    if (state.mode === "scroll") {
      if (state.scrollEl) {
        if (state.scrollAxis === "y") state.scrollEl.scrollTop = state.startScroll - dy;
        else state.scrollEl.scrollLeft = state.startScroll - dx;
      }
      event.preventDefault();
      return;
    }

    if (state.mode === "drag" && state.started) {
      event.preventDefault();
      scheduleFrame();
    }
  }

  function updateChipDrag(state: ChipDragState): void {
    if (!state.started) return;
    const x = state.lastClientX;
    const y = state.lastClientY;
    positionGhost(state.ghost, state.ghostOffsetX, state.ghostOffsetY, x, y);

    const docNow = host.getDoc();
    const geometry = host.getGeometry();
    const rootRect = host.root.getBoundingClientRect();
    const outside =
      x < rootRect.left || x > rootRect.right || y < rootRect.top || y > rootRect.bottom;
    const under = outside ? null : doc.elementFromPoint(x, y);

    let target: ChipTarget | null = null;
    let stripEl: HTMLElement | null = null;
    let pipeEl: HTMLElement | null = null;

    if (outside || !(under instanceof Element) || !host.root.contains(under)) {
      target = { kind: "detach" };
    } else if (under.closest(".nl-pipe-manager")) {
      // The runtime manager panel is not a drop target for doc nodes.
      target = null;
    } else {
      const strip = under.closest<HTMLElement>(".nl-pipe-strip");
      if (strip?.dataset.pipeId) {
        const pipeId = strip.dataset.pipeId;
        if (chipValidParent(docNow, pipeId, state.nodeId, state.isPipe)) {
          const tabs = strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
          target = {
            kind: "pipe",
            parentId: pipeId,
            index: chipIndexFromStrip(tabs, x, y, state.nodeId),
          };
          stripEl = strip;
          pipeEl = host.getNodeElement(pipeId);
        }
      } else {
        const pipe = under.closest<HTMLElement>(".nl-pipe");
        const pipeId = pipe?.dataset.nodeId;
        if (pipe && pipeId && chipValidParent(docNow, pipeId, state.nodeId, state.isPipe)) {
          const box = geometry.byId.get(pipeId);
          if (box && box.flowAxis) {
            const offset = dropOffsetInPipe(pipeId, box, x, y);
            target = {
              kind: "pipe",
              parentId: pipeId,
              index: dropIndexInPipe(geometry, pipeId, offset, state.nodeId),
            };
            pipeEl = pipe;
          }
        }
      }
    }

    state.target = target;
    setChipGhostDetach(state, false);

    if (!target) {
      clearChipDropLine(state);
      clearChipIndicator(state);
      highlightChip(state, null);
      host.root.classList.remove("is-detaching");
      stopAutoScroll();
      return;
    }

    if (target.kind === "detach") {
      clearChipDropLine(state);
      clearChipIndicator(state);
      highlightChip(state, null);
      host.root.classList.add("is-detaching");
      setChipGhostDetach(state, true);
      stopAutoScroll();
      return;
    }

    host.root.classList.remove("is-detaching");
    if (stripEl) {
      clearChipIndicator(state);
      highlightChip(state, stripEl);
      const tabs = stripEl.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (tabs) {
        const line = ensureChipDropLine(state, tabs);
        positionChipDropLine(line, tabs, target.index, state.nodeId);
        autoScrollInto([tabs]);
      }
    } else if (pipeEl) {
      clearChipDropLine(state);
      highlightChip(state, pipeEl);
      const box = geometry.byId.get(target.parentId);
      const track = pipeEl.querySelector<HTMLElement>(".nl-pipe-track");
      if (box && track) {
        const indicator = ensureChipIndicator(state, track);
        placePipeIndicator(indicator, box, target.index, state.nodeId, geometry);
      }
      const scroller = host.getScrollElement(target.parentId);
      autoScrollInto([scroller]);
    }
  }

  function setChipGhostDetach(state: ChipDragState, detach: boolean): void {
    const ghost = state.ghost;
    if (!ghost) return;
    const isDetach = ghost.classList.contains("is-detach");
    if (isDetach === detach) return;
    ghost.classList.toggle("is-detach", detach);
    if (ghost.classList.contains("is-element")) return;
    const detachLabel = t(state.isPipe ? "dom.drop.detachPipe" : "dom.drop.detachPane");
    ghost.textContent = detach ? `${state.chipLabel} · ${detachLabel}` : state.chipLabel;
  }

  function ensureChipDropLine(state: ChipDragState, tabs: HTMLElement): HTMLElement {
    if (state.dropLine && state.dropLineParent === tabs) return state.dropLine;
    state.dropLine?.remove();
    const line = doc.createElement("div");
    line.className = "nl-drop-line";
    tabs.appendChild(line);
    state.dropLine = line;
    state.dropLineParent = tabs;
    return line;
  }

  function positionChipDropLine(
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

  function clearChipDropLine(state: ChipDragState): void {
    state.dropLine?.remove();
    state.dropLine = null;
    state.dropLineParent = null;
  }

  function ensureChipIndicator(state: ChipDragState, track: HTMLElement): HTMLElement {
    if (state.indicator && state.indicatorParent === track) return state.indicator;
    state.indicator?.remove();
    const indicator = doc.createElement("div");
    indicator.className = "nl-drop-indicator";
    track.appendChild(indicator);
    state.indicator = indicator;
    state.indicatorParent = track;
    return indicator;
  }

  function clearChipIndicator(state: ChipDragState): void {
    state.indicator?.remove();
    state.indicator = null;
    state.indicatorParent = null;
  }

  function highlightChip(state: ChipDragState, element: HTMLElement | null): void {
    if (state.highlighted === element) return;
    state.highlighted?.classList.remove("is-drop-target");
    element?.classList.add("is-drop-target");
    state.highlighted = element;
  }

  function finishChipDrag(state: ChipDragState, commit: boolean): void {
    if (chipDrag === state) chipDrag = null;
    if (state.longPressTimer !== null) {
      win.clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
    state.grabEl.classList.remove("is-drag-source");
    if (!state.started) return;

    scheduler.cancel();
    frameQueued = false;
    stopAutoScroll();
    try {
      if (state.grabEl.hasPointerCapture(state.pointerId)) state.grabEl.releasePointerCapture(state.pointerId);
    } catch {
      // already released
    }
    state.ghost?.remove();
    clearChipDropLine(state);
    clearChipIndicator(state);
    state.highlighted?.classList.remove("is-drop-target");
    host.root.classList.remove("is-detaching");
    host.setDragging(false);
    suppressNextClick();
    if (!commit || !state.target) return;

    const target = state.target;
    if (target.kind === "detach") {
      const docNow = host.getDoc();
      if (state.isPipe) {
        // A nested pipe chip dropped outside the layout tears the whole group
        // out of its parent pipe and parks it beside its former parent at the
        // layer root.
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
      if (!detachPaneIntoNewPipe(state.nodeId)) return;
      activateAfterDrag(state.nodeId);
      return;
    }

    if (state.isPipe) {
      host.emit({ type: "move-pipe", pipeId: state.nodeId, parentId: target.parentId, index: target.index });
    } else {
      host.emit({ type: "move-pane", paneId: state.nodeId, parentId: target.parentId, index: target.index });
      activateAfterDrag(state.nodeId);
    }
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
    const index = parentBox.children.findIndex((child) => child.id === nodeId);
    const trailing = splitter.dataset.trailing === "true";
    const nextBox = trailing ? undefined : index >= 0 ? parentBox.children[index + 1] : undefined;
    if (!trailing && !nextBox) return;
    const startExtent = axis === "x" ? box.width : box.height;
    const nextStartExtent = nextBox ? (axis === "x" ? nextBox.width : nextBox.height) : 0;
    const docNow = host.getDoc();
    const mode = trailing ? "extend" : resolvePipeTraits(docNow, parentBox.id).resizeMode;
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
      clickMoved: false,
      wasActive: activeEdge === splitter,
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
    if (distance >= 2) state.clickMoved = true;
    if (!state.moved) {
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
      // The pair bbox follows the previewed geometry while dragging.
      applyEdgeHighlight();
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
      // Cancelling a gesture restores whether the edge was armed beforehand.
      if (!state.wasActive && activeEdge === state.grabEl) clearActiveEdge();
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
    // A still hold that is released after the threshold toggles flow; moving
    // after the hold cancels the hold and becomes a resize (checked above).
    if (performance.now() - state.startedAt >= splitterLongPressMs) {
      const current = host.getDoc();
      if (current.nodes[state.parentPipeId]?.kind === "pipe") {
        host.emit({
          type: "set-pipe-flow",
          pipeId: state.parentPipeId,
          flow: resolvePipeTraits(current, state.parentPipeId).flow === "tabs" ? "scroll" : "tabs",
        });
      }
      finishHighlight();
      return;
    }
    // A plain click never toggles immediately: the first click arms the edge,
    // and only a second click on the same armed edge switches extend ↔ resize.
    // Any pointer movement (even below the resize threshold) cancels the click.
    if (!state.clickMoved && state.nextNodeId !== null) {
      if (state.wasActive) {
        host.emit({
          type: "set-pipe-resize-mode",
          pipeId: state.parentPipeId,
          mode: state.mode === "resize" ? "extend" : "resize",
        });
      } else {
        setActiveEdge(state.grabEl);
      }
    }
    finishHighlight();
  }

  // --- pointer lifecycle --------------------------------------------------

  const onPointerUp = (event: PointerEvent): void => {
    if (chipDrag && event.pointerId === chipDrag.pointerId) {
      const state = chipDrag;
      if (state.started) finishChipDrag(state, true);
      else finishChipDrag(state, false);
      return;
    }
    if (stripSwipe && event.pointerId === stripSwipe.pointerId) {
      stripSwipe = null;
      return;
    }
    if (drag && event.pointerId === drag.pointerId) {
      finishDrag(true);
      return;
    }
    if (resize && event.pointerId === resize.pointerId) finishResize(true);
  };

  const onPointerCancel = (event: PointerEvent): void => {
    if (chipDrag && event.pointerId === chipDrag.pointerId) finishChipDrag(chipDrag, false);
    if (stripSwipe && event.pointerId === stripSwipe.pointerId) stripSwipe = null;
    if (drag && event.pointerId === drag.pointerId) finishDrag(false);
    if (resize && event.pointerId === resize.pointerId) finishResize(false);
  };

  const onLostCapture = (event: PointerEvent): void => {
    // Touch pointers get an implicit capture on the element under the finger
    // (e.g. the pane header). When the gesture starts we move capture to the
    // grab element; that releases the old implicit capture and fires a
    // `lostpointercapture` on the header — ignore that, it is not a cancel.
    if (chipDrag && event.pointerId === chipDrag.pointerId && event.target === chipDrag.grabEl) {
      finishChipDrag(chipDrag, false);
    } else if (drag && event.pointerId === drag.pointerId && event.target === drag.grabEl) {
      finishDrag(false);
    } else if (resize && event.pointerId === resize.pointerId && event.target === resize.grabEl) {
      finishResize(false);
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
    const tab = target.closest<HTMLElement>(CHIPS);
    if (tab) {
      const childId = tab.dataset.childId;
      const pipeId = tab.dataset.pipeId;
      if (!childId || !pipeId) return;
      const docNow = host.getDoc();
      const layer = activeLayer(docNow);
      if (!layer) return;
      const paneId = focusTargetInSubtree(docNow, layer, childId);
      if (!paneId) return;
      host.activate(paneId, { by: "strip", camera: "nearest", closeManager: true });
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
        "input, textarea, select, button, a[href], [contenteditable], [data-no-drag], iframe, .nl-pipe-manager, .nl-pipe-strip, .nl-shell-editor, .cm-editor, .cm-tooltip",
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
    // Manager body scrolling stays native (pipe-body[data-flow="y"]).
    if (target.closest(".nl-pipe-manager")) return;
    scrollFlowAxisFromBackground(event, target);
  };

  // --- keyboard -----------------------------------------------------------

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      if (drag || resize || chipDrag?.started) {
        finishDrag(false);
        finishResize(false);
        if (chipDrag) finishChipDrag(chipDrag, false);
        event.preventDefault();
        return;
      }
      if (activeEdge) {
        clearActiveEdge();
        applyEdgeHighlight();
        event.preventDefault();
        return;
      }
      if (host.exitFill()) {
        event.preventDefault();
        return;
      }
      if (host.root.querySelector(".nl-pipe-manager")) {
        host.setPipeManager(null);
        event.preventDefault();
        return;
      }
      if (host.collapseExpanded()) {
        event.preventDefault();
      }
      return;
    }
    if (!keyboardEnabled) return;
    if (isInteractiveTarget(event.target)) return;
    if (!event.altKey || event.metaKey) return;
    const docNow = host.getDoc();
    const geometry = host.getGeometry();
    const active = activeLayer(docNow)?.activePaneId ?? null;
    const box = active ? geometry.byId.get(active) : undefined;
    const direction = directionFromKey(event);

    if (direction) {
      // Alt ≈ niri Mod (Super on Wayland). Claim the combination even when
      // no neighbour exists, otherwise browser Alt+Left/Right navigates back.
      event.preventDefault();
      if (!active) return;
      // Alt+hjkl/arrows focus, Alt+Shift moves the pane, Alt+Ctrl moves the
      // owning pipe left/right.
      if (event.ctrlKey) {
        if (direction !== "left" && direction !== "right") return;
        const owningPipeId = box?.parentId ?? null;
        const command = owningPipeId ? movePipeCommandFor(docNow, owningPipeId, direction) : null;
        if (command) {
          host.emit(command);
          event.preventDefault();
        }
        return;
      }
      if (event.shiftKey) {
        const command = moveCommandFor(docNow, active, direction);
        if (command) {
          host.emit(command);
          event.preventDefault();
        }
        return;
      }
      const next = neighborPane(geometry, active, direction);
      if (!next) return;
      event.preventDefault();
      host.activate(next, { by: "keyboard", camera: "nearest" });
      return;
    }

    if (!active || event.ctrlKey) return;
    const key = event.key;
    if (key === "-" || key === "_" || key === "=" || key === "+") {
      const base = config.resizeStep ?? 40;
      const step = event.shiftKey ? base * 3 : base;
      const grow = key === "=" || key === "+";
      const command = resizeCommandFor(docNow, active, grow ? step : -step, geometry);
      if (command) {
        host.emit(command);
        event.preventDefault();
      }
    }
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

  const onDoubleClick = (event: MouseEvent): void => {
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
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
    if (chipDrag) finishChipDrag(chipDrag, false);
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
  host.root.addEventListener("pointermove", onPointerMove);
  host.root.addEventListener("dblclick", onDoubleClick);
  host.root.addEventListener("touchstart", onTouchStart, { passive: false });
  host.root.addEventListener("touchmove", onTouchMove, { passive: false });
  host.root.addEventListener("touchend", onTouchEnd);
  host.root.addEventListener("touchcancel", onTouchEnd);
  host.root.addEventListener("pointerup", onPointerUp);
  host.root.addEventListener("pointercancel", onPointerCancel);
  host.root.addEventListener("lostpointercapture", onLostCapture as EventListener);
  host.root.addEventListener("click", onClick);
  host.root.addEventListener("wheel", onWheel, { passive: false });
  host.root.addEventListener("keydown", onKeyDown);
  host.root.addEventListener("focusin", onFocusIn);
  doc.addEventListener("pointerdown", onDocumentPointerDown, true);
  win.addEventListener("blur", onWindowBlur);

  function onWindowBlur(): void {
    finishDrag(false);
    finishResize(false);
    if (chipDrag) finishChipDrag(chipDrag, false);
    stripSwipe = null;
    hoveredEdge = null;
    clearActiveEdge();
    applyEdgeHighlight();
  }

  return {
    get dragging() {
      return Boolean(drag?.started || chipDrag?.started);
    },
    get resizing() {
      return resize !== null;
    },
    cancel() {
      const had = Boolean(drag || resize || chipDrag?.started);
      finishDrag(false);
      finishResize(false);
      if (chipDrag) finishChipDrag(chipDrag, false);
      stripSwipe = null;
      return had;
    },
    destroy() {
      finishDrag(false);
      finishResize(false);
      if (chipDrag) finishChipDrag(chipDrag, false);
      stripSwipe = null;
      if (suppressTimer !== null) win.clearTimeout(suppressTimer);
      scheduler.cancel();
      clearActiveEdge();
      clearEdgeHighlight();
      threeFinger = null;
      doc.removeEventListener("pointerdown", onDocumentPointerDown, true);
      host.root.removeEventListener("pointerdown", onPointerDown);
      host.root.removeEventListener("pointerover", onPointerOver);
      host.root.removeEventListener("pointerout", onPointerOut);
      host.root.removeEventListener("pointermove", onPointerMove);
      host.root.removeEventListener("dblclick", onDoubleClick);
      host.root.removeEventListener("touchstart", onTouchStart);
      host.root.removeEventListener("touchmove", onTouchMove);
      host.root.removeEventListener("touchend", onTouchEnd);
      host.root.removeEventListener("touchcancel", onTouchEnd);
      host.root.removeEventListener("pointerup", onPointerUp);
      host.root.removeEventListener("pointercancel", onPointerCancel);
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

function directionFromKey(event: KeyboardEvent): "left" | "right" | "up" | "down" | null {
  switch (event.key) {
    case "ArrowLeft":
    case "h":
    case "H":
      return "left";
    case "ArrowRight":
    case "l":
    case "L":
      return "right";
    case "ArrowUp":
    case "k":
    case "K":
      return "up";
    case "ArrowDown":
    case "j":
    case "J":
      return "down";
    default:
      return null;
  }
}

/** Exported for tests / hosts that mirror the drop logic. */
export type { DropTarget, NodeBox };
