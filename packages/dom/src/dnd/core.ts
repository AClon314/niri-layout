/**
 * Shared drag-and-drop core.
 *
 * Both backends (Pointer Events and native HTML5 DnD) feed source info,
 * pointer coordinates and a hit-test function into this module. It resolves
 * drop targets, renders drop feedback (line/indicator/hint/popout hint/
 * highlight/announcements), drives edge auto-scroll and commits the same
 * move/wrap/group/detach/onDragOut commands. Runtime-only: no state is ever
 * written into LayoutDoc.
 */
import {
  PIPE_HUE_COLOR_KEYS,
  autoPipeIdentity,
  dropIndexInPipe,
  findNodePosition,
  isAncestor,
  isRootPipe,
  parentPipeOf,
  resolveInputPriority,
  resolveNodePopoutable,
  resolvePipeUngroupable,
  siblingPipeLabels,
  type LayoutDoc,
  type LayoutGeometry,
  type NodeBox,
  type NodeId,
  type PaneId,
  type Pipe,
  type Size,
} from "@niri-layout/core";
import type { LayoutI18n } from "../i18n.ts";
import { createAutoScroller, type AutoScroller } from "../scroll.ts";
import { resolveEffectiveDragOutPopout } from "./environment.ts";
import {
  chipIndexFromStrip,
  positionSingleBarDropLine,
  resolveSingleBarStripTarget,
  stripChips,
  stripScrollAxis,
} from "../single-bar-target.ts";
import type {
  DragFeedbackState,
  DragHitTest,
  DropTarget,
  InteractionConfig,
  InteractionHost,
  PaneDropDirection,
  PaneDropZone,
} from "./types.ts";

export interface DragCoreOptions {
  host: InteractionHost;
  t: LayoutI18n["t"];
  autoScroll: { edge?: number; maxSpeed?: number } | null;
  onDragOut?: InteractionConfig["onDragOut"];
  announce(message: string): void;
  /** Backend-agnostic detach visual change (pointer preview applies it; native ignores). */
  onDetachChange?: (
    detach: boolean,
    popout: "pip" | "window" | "tab" | null,
  ) => void;
}

export interface DragCore {
  update(
    state: DragFeedbackState,
    clientX: number,
    clientY: number,
    hitTest?: DragHitTest,
  ): DropTarget | null;
  /** Apply feedback for an externally resolved target (branch import preview). */
  applyExternalFeedback(
    state: DragFeedbackState,
    target: DropTarget | null,
    clientX: number,
    clientY: number,
    hitTest?: DragHitTest,
  ): void;
  clearFeedback(state: DragFeedbackState): void;
  commit(state: DragFeedbackState, target?: DropTarget | null): void;
  /** Resolve a shared pipe/strip target for an external branch drop. */
  resolveExternalDropTarget(
    clientX: number,
    clientY: number,
    hitTest?: DragHitTest,
  ): Extract<DropTarget, { kind: "pipe" | "strip" }> | null;
  /** Resolve parent pipe + insertion index for an external branch drop. */
  resolveExternalTarget(
    clientX: number,
    clientY: number,
    hitTest?: DragHitTest,
  ): { parentId: NodeId; index: number } | null;
  stopAutoScroll(): void;
}

function pipeScopeForTarget(target: Element, docNow: LayoutDoc): NodeId | undefined {
  const nodeEl = target.closest<HTMLElement>(".nl-pane[data-node-id], .nl-pipe[data-node-id]");
  const id = nodeEl?.dataset.nodeId;
  if (!id) return undefined;
  const node = docNow.nodes[id];
  if (!node) return undefined;
  if (node.kind === "pipe") return id;
  return parentPipeOf(docNow, id)?.id;
}

/** Shared input-priority check used by pointer and native drag starts. */
export function gesturesYieldToPane(
  target: Element,
  docNow: LayoutDoc,
  pipeId?: NodeId,
): boolean {
  const priority = resolveInputPriority(
    docNow,
    pipeId ?? pipeScopeForTarget(target, docNow),
  );
  if (priority.gestures[0] === "host") return true;
  if (priority.gestures[0] === "pane") {
    return Boolean(target.closest(".nl-pane-body, .nl-pane-content"));
  }
  return false;
}

function lockedSourceParentId(docNow: LayoutDoc, nodeId: NodeId): NodeId | null {
  const pos = findNodePosition(docNow, nodeId);
  if (!pos) return null;
  const parent = docNow.nodes[pos.parentId];
  if (!parent || parent.kind !== "pipe") return null;
  return resolvePipeUngroupable(parent) ? null : parent.id;
}

export function dragValidParent(
  docNow: LayoutDoc,
  pipeId: NodeId,
  nodeId: NodeId,
  isPipe: boolean,
): boolean {
  const pipe = docNow.nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return false;
  const lockedParent = lockedSourceParentId(docNow, nodeId);
  if (lockedParent !== null && pipeId !== lockedParent) return false;
  if (!isPipe) return true;
  return pipeId !== nodeId && !isAncestor(docNow, nodeId, pipeId);
}

export function createDragCore(options: DragCoreOptions): DragCore {
  const { host, t, autoScroll: autoScrollConfig, onDragOut } = options;
  const doc = host.root.ownerDocument;
  const scrollers = new Map<HTMLElement, AutoScroller>();
  const defaultHitTest: DragHitTest = (clientX, clientY) => doc.elementFromPoint(clientX, clientY);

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
        stateLastX ?? 0,
        stateLastY ?? 0,
      );
    }
  }

  let stateLastX = 0;
  let stateLastY = 0;

  function stopAutoScroll(): void {
    for (const scroller of scrollers.values()) scroller.stop();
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

  function ensureDragDropLine(state: DragFeedbackState, tabs: HTMLElement): HTMLElement {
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

  function removeDragDropLine(state: DragFeedbackState): void {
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

  function ensureDragIndicator(state: DragFeedbackState, track: HTMLElement): HTMLElement {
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

  function removeDragIndicator(state: DragFeedbackState): void {
    state.indicator?.remove();
    state.indicator = null;
    state.indicatorParent = null;
  }

  function highlightDrag(
    state: DragFeedbackState,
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

  function hideDragHint(state: DragFeedbackState): void {
    state.hint?.remove();
    state.hint = null;
  }

  function hidePopoutHint(state: DragFeedbackState): void {
    state.popoutHint?.remove();
    state.popoutHint = null;
  }

  function showPopoutHint(
    state: DragFeedbackState,
    popout: "pip" | "window" | "tab",
  ): void {
    let hint = state.popoutHint;
    if (!hint) {
      hint = doc.createElement("div");
      hint.className = "nl-popout-hint";
      hint.setAttribute("aria-hidden", "true");
      hint.dataset.dropKind = "popout";
      const icon = doc.createElement("span");
      icon.className = "nl-popout-hint-icon";
      icon.textContent = "↗";
      const text = doc.createElement("span");
      text.className = "nl-popout-hint-text";
      const kind = doc.createElement("span");
      kind.className = "nl-popout-hint-kind";
      hint.append(icon, text, kind);
      host.root.appendChild(hint);
      state.popoutHint = hint;
    }
    hint.dataset.popout = popout;
    const text = hint.querySelector<HTMLElement>(".nl-popout-hint-text");
    const kind = hint.querySelector<HTMLElement>(".nl-popout-hint-kind");
    if (text) text.textContent = t("dom.drop.popoutHint");
    if (kind) kind.textContent = t(`dom.drop.popoutKinds.${popout}`);
  }

  function ensureDragHint(
    state: DragFeedbackState,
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
    state: DragFeedbackState,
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
    state: DragFeedbackState,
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
    state: DragFeedbackState,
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

  function resolveDragTarget(
    state: DragFeedbackState,
    clientX: number,
    clientY: number,
    hitTest: DragHitTest,
  ): DropTarget | null {
    const docNow = host.getDoc();
    const lockedParent = lockedSourceParentId(docNow, state.nodeId);
    const rect = host.root.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      if (lockedParent !== null) return null;
      return { kind: "detach" };
    }
    const geometry = host.getGeometry();
    const under = hitTest(clientX, clientY);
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
          dragValidParent,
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
            if (!wantsGroup || lockedParent !== null) {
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

  function applyFeedback(
    state: DragFeedbackState,
    target: DropTarget | null,
    pointerX: number,
    pointerY: number,
    hitTest: DragHitTest,
  ): void {
    stateLastX = pointerX;
    stateLastY = pointerY;
    const detachPopout =
      target?.kind === "detach" && resolveNodePopoutable(host.getDoc(), state.nodeId)
        ? resolveEffectiveDragOutPopout(host.getDoc(), undefined, state.sourcePipeId)
        : "none";
    const detachPopoutKind = detachPopout === "none" ? null : detachPopout;
    if (!target) options.announce("");
    else if (target.kind === "detach") {
      options.announce(
        detachPopoutKind
          ? t("dom.drop.popoutHint")
          : t(state.isPipe ? "dom.drop.detachPipe" : "dom.drop.detachPane"),
      );
    } else if (target.kind === "strip" || target.kind === "pipe") {
      const pipe = host.getDoc().nodes[target.parentId];
      const pipeName = pipe?.kind === "pipe" ? (pipe.label ?? pipe.id) : target.parentId;
      options.announce(t("dom.drop.intoPipe", { pipe: pipeName }));
    } else options.announce(paneDropText(state, target, host.getDoc()));
    host.root.classList.remove("is-detaching", "is-detaching-popout");
    options.onDetachChange?.(false, null);
    // Keep indicator/line/hint elements alive across frames; only remove the
    // visuals the current target does not use.
    let keepLine = false;
    let keepIndicator = false;
    let keepHint = false;
    let keepPopoutHint = false;
    const trimVisuals = (): void => {
      if (!keepLine) removeDragDropLine(state);
      if (!keepIndicator) removeDragIndicator(state);
      if (!keepHint) hideDragHint(state);
      if (!keepPopoutHint) hidePopoutHint(state);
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
      stopAutoScroll();
      if (detachPopoutKind) {
        host.root.classList.add("is-detaching-popout");
        options.onDetachChange?.(true, detachPopoutKind);
        showPopoutHint(state, detachPopoutKind);
        keepPopoutHint = true;
      } else {
        options.onDetachChange?.(true, null);
        hidePopoutHint(state);
      }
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
      const underPointer = hitTest(pointerX, pointerY);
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

  function makeFreshPipe(
    docNow: LayoutDoc,
    flowAxis: "x" | "y",
    parentId: NodeId,
  ): Pipe {
    let id = "";
    do {
      id = `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    } while (docNow.nodes[id]);
    const identity = autoPipeIdentity({
      id,
      takenLabels: siblingPipeLabels(docNow, parentId),
      colorNames: PIPE_HUE_COLOR_KEYS.map((key) => t(`dom.pipeHueColors.${key}`)),
    });
    return {
      kind: "pipe",
      id,
      flowAxis,
      label: identity.label,
      color: identity.color,
      children: [],
    };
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
    const pipe = makeFreshPipe(docNow, sourcePipe.flowAxis, parentId);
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

  function commitFeedbackState(
    state: DragFeedbackState,
    target: DropTarget | null,
  ): void {
    if (!target) return;
    const lockedParent = lockedSourceParentId(host.getDoc(), state.nodeId);
    if (target.kind === "detach") {
      if (lockedParent !== null) return;
      const popout = resolveNodePopoutable(host.getDoc(), state.nodeId)
        ? resolveEffectiveDragOutPopout(host.getDoc(), undefined, state.sourcePipeId)
        : "none";
      if (popout !== "none") {
        let handled: boolean | void = false;
        try {
          handled = onDragOut?.({
            nodeId: state.nodeId,
            isPipe: state.isPipe,
            sourcePipeId: state.sourcePipeId,
            popout,
          });
        } catch {
          // A throwing host callback must not abort the drop: fall back to the
          // classic in-layout detach/wrap behavior.
          handled = false;
        }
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
      if (lockedParent !== null) return;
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
        pipe: makeFreshPipe(docNow, flowAxis, target.parentId),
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

  /** Resolve a shared pipe/strip target + insertion slot for an external branch payload. */
  function resolveExternalDropTarget(
    clientX: number,
    clientY: number,
    hitTest: DragHitTest = defaultHitTest,
  ): Extract<DropTarget, { kind: "pipe" | "strip" }> | null {
    const rect = host.root.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    const under = hitTest(clientX, clientY);
    if (!(under instanceof Element) || !host.root.contains(under)) return null;
    if (under.closest(".nl-pipe-settings") || under.closest(".nl-settings-panel")) return null;
    const docNow = host.getDoc();
    const geometry = host.getGeometry();

    const stripEl = under.closest<HTMLElement>(".nl-pipe-strip");
    if (stripEl) {
      const pipeId = stripEl.dataset.pipeId;
      if (!pipeId) return null;
      const tabs = stripEl.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
      if (tabs?.classList.contains("nl-single-tabs-track")) {
        const target = resolveSingleBarStripTarget(
          docNow,
          tabs,
          pipeId,
          under,
          { nodeId: "", isPipe: false },
          clientX,
          clientY,
          () => true,
        );
        if (!target || docNow.nodes[target.parentId]?.kind !== "pipe") return null;
        return target;
      }
      if (docNow.nodes[pipeId]?.kind !== "pipe") return null;
      return {
        kind: "strip",
        parentId: pipeId,
        index: chipIndexFromStrip(tabs, clientX, clientY, ""),
      };
    }

    const pipeEl = under.closest<HTMLElement>(".nl-pipe");
    const pipeId = pipeEl?.dataset.nodeId;
    if (!pipeEl || !pipeId || !host.root.contains(pipeEl)) return null;
    if (docNow.nodes[pipeId]?.kind !== "pipe") return null;
    const box = geometry.byId.get(pipeId);
    if (!box || box.flowAxis === null) return null;
    const offset = dropOffsetInPipe(pipeId, box, clientX, clientY);
    const index = dropIndexInPipe(geometry, pipeId, offset, "");
    return { kind: "pipe", parentId: pipeId, index };
  }

  /** Resolve a parent pipe + insertion slot for an external branch payload. */
  function resolveExternalTarget(
    clientX: number,
    clientY: number,
    hitTest: DragHitTest = defaultHitTest,
  ): { parentId: NodeId; index: number } | null {
    const target = resolveExternalDropTarget(clientX, clientY, hitTest);
    return target ? { parentId: target.parentId, index: target.index } : null;
  }

  return {
    update(state, clientX, clientY, hitTest = defaultHitTest) {
      state.lastClientX = clientX;
      state.lastClientY = clientY;
      const target = resolveDragTarget(state, clientX, clientY, hitTest);
      state.target = target;
      applyFeedback(state, target, clientX, clientY, hitTest);
      return target;
    },
    applyExternalFeedback(state, target, clientX, clientY, hitTest = defaultHitTest) {
      state.lastClientX = clientX;
      state.lastClientY = clientY;
      state.target = target;
      applyFeedback(state, target, clientX, clientY, hitTest);
    },
    clearFeedback(state) {
      stopAutoScroll();
      options.announce("");
      removeDragDropLine(state);
      removeDragIndicator(state);
      hideDragHint(state);
      hidePopoutHint(state);
      state.highlighted?.classList.remove("is-drop-target");
      state.highlighted = null;
      host.root.classList.remove("is-detaching", "is-detaching-popout");
    },
    commit(state, target = state.target) {
      commitFeedbackState(state, target);
    },
    resolveExternalDropTarget,
    resolveExternalTarget,
    stopAutoScroll,
  };
}
