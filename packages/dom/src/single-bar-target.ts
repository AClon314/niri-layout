/** Pure DOM/geometry helpers for drag targets inside the global single tabs bar. */
import type { LayoutDoc, NodeId, Pipe } from "@niri-layout/core";
import { stripAxis } from "./dom.ts";

export const STRIP_CHIP_SELECTOR = ".nl-pipe-strip-tab";

export interface SingleBarStripTarget {
  kind: "strip";
  parentId: NodeId;
  index: number;
  singleBar?: true;
  rootPipeId?: NodeId;
  anchorId?: NodeId | null;
  after?: boolean;
  visualAnchorEl?: HTMLElement;
}

export interface SingleBarDragInfo {
  nodeId: NodeId;
  isPipe: boolean;
}

export function stripScrollAxis(element: Element | null): "x" | "y" {
  const strip = element?.closest<HTMLElement>(".nl-pipe-strip");
  return stripAxis(
    strip?.dataset.stripPosition ?? strip?.closest<HTMLElement>(".nl-pipe")?.dataset.stripPosition,
  );
}

export function stripChips(
  tabs: HTMLElement,
  draggedId: NodeId,
  selector: string = STRIP_CHIP_SELECTOR,
): HTMLElement[] {
  return Array.from(tabs.querySelectorAll<HTMLElement>(selector)).filter(
    (item) => item.dataset.childId !== draggedId,
  );
}

export function chipIndexFromStrip(
  tabs: HTMLElement | null,
  clientX: number,
  clientY: number,
  draggedId: NodeId,
  selector: string = STRIP_CHIP_SELECTOR,
): number {
  if (!tabs) return 0;
  const vertical = stripScrollAxis(tabs) === "y";
  const chips = stripChips(tabs, draggedId, selector);
  for (let index = 0; index < chips.length; index += 1) {
    const rect = chips[index]!.getBoundingClientRect();
    const midpoint = vertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
    if ((vertical ? clientY : clientX) < midpoint) return index;
  }
  return chips.length;
}

/** Direct child representative elements of targetPipeId inside the global single tabs bar. */
export function singleBarDirectItems(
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

export function singleBarItemId(item: HTMLElement): NodeId | undefined {
  return item.matches("[data-single-tab-group-wrap]")
    ? item.dataset.singleTabGroupWrap
    : item.dataset.childId;
}

export function singleBarInsertionIndexFromAnchor(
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

export function singleBarDirectItemElement(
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

/** Resolve a strip insertion target inside the global single tabs bar. */
export function resolveSingleBarStripTarget(
  docNow: LayoutDoc,
  tabs: HTMLElement,
  rootPipeId: NodeId,
  under: Element,
  state: SingleBarDragInfo,
  clientX: number,
  clientY: number,
  validParent: (
    doc: LayoutDoc,
    parentId: NodeId,
    childId: NodeId,
    isPipe: boolean,
  ) => boolean,
): SingleBarStripTarget | null {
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
  ): SingleBarStripTarget | null => {
    if (!validParent(docNow, parentId, state.nodeId, state.isPipe)) return null;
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

export function positionSingleBarDropLine(
  line: HTMLElement,
  tabs: HTMLElement,
  target: SingleBarStripTarget,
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
