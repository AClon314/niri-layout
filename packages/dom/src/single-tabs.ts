import type { LayoutDoc, LayoutNode, NodeId, PaneId, Pipe } from "@niri-layout/core";
import {
  findNodePosition,
  isAncestor,
  nodeDisplayTitle,
  pipeHueFromId,
} from "@niri-layout/core";
import { el, stripAxis, validCssColor } from "./dom.ts";
import type { MountHooks, StripChipContext } from "./mount-options.ts";

export function renderStripChipContent(
  render: MountHooks["renderStripChip"],
  cleanups: Array<() => void>,
  node: LayoutNode | undefined,
  context: Pick<StripChipContext, "chip" | "pipeId" | "title" | "active">,
): void {
  const content = el("span", {
    className: "nl-pipe-strip-tab-content",
    attrs: { "data-nl-part": "chip-content" },
  });
  context.chip.appendChild(content);
  if (render && node) {
    const result = render(node, content, {
      ...context, childId: node.id, kind: node.kind, node, content,
    });
    if (typeof result === "function") cleanups.push(result);
    if (result !== false) return;
  }
  content.appendChild(el("span", { className: "nl-pipe-strip-tab-text", text: context.title }));
}

export interface SingleTabsRecord {
  id: NodeId;
  el: HTMLElement;
  strip: HTMLElement | null;
  stripKey: string;
  stripActive: NodeId | null;
  stripCleanups: Array<() => void>;
}

export interface SingleTabsToggle {
  pipeId: NodeId;
  collapsed: boolean;
}

export interface SingleTabsContext {
  doc(): LayoutDoc;
  t(key: string, params?: Record<string, string | number>): string;
  renderStripChip: MountHooks["renderStripChip"];
  i18nRevision(): number;
  settingsDomId(pipeId: NodeId): string;
  instanceId: number;
  singleBarGroupSeq: number;
  collapsed: Set<NodeId>;
  pendingToggle(): SingleTabsToggle | null;
  clearPendingToggle(): void;
  scheduleReveal(pipeId: NodeId): void;
  scheduleStripOverflow(pipeId: NodeId): void;
  activeElement(): Element | null;
}

/**
 * Stable OKLCH hue seed for the global single tabs bar. `pipe.id` is the
 * immutable identity of a pipe; label/color/children/size can change without
 * the group hue jumping around. Explicit Pipe.color still wins as an override.
 */
function singleBarGroupHue(pipe: Pipe): number {
  return pipeHueFromId(pipe.id);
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

function singleBarPaneCount(ctx: SingleTabsContext, pipeId: NodeId, memo: Map<NodeId, number>): number {
  const cached = memo.get(pipeId);
  if (cached !== undefined) return cached;
  const node = ctx.doc().nodes[pipeId];
  if (!node || node.kind !== "pipe") return 0;
  let count = 0;
  for (const childId of node.children) {
    const child = ctx.doc().nodes[childId];
    if (!child) continue;
    if (child.kind === "pane") count += 1;
    else count += singleBarPaneCount(ctx, childId, memo);
  }
  memo.set(pipeId, count);
  return count;
}

function singleBarGroupPath(ctx: SingleTabsContext, pipe: Pipe, activePane: PaneId | null): boolean {
  return activePane !== null && isAncestor(ctx.doc(), pipe.id, activePane);
}

function singleBarSignature(
  ctx: SingleTabsContext,
  pipe: Pipe,
  activePane: PaneId | null,
  countMemo: Map<NodeId, number>,
): string {
  const children = pipe.children
    .map((childId) => {
      const child = ctx.doc().nodes[childId];
      if (!child) return "";
      if (child.kind === "pane") {
        return `p:${child.id}:${child.title ?? ""}:${child.paneType ?? ""}:${activePane === child.id ? "1" : "0"}`;
      }
      if (child.kind === "stack") {
        return `s:${child.id}:${child.label ?? ""}:${child.items.length}`;
      }
      const collapsed = ctx.collapsed.has(childId);
      const activePath = singleBarGroupPath(ctx, child, activePane);
      return `g:${child.id}:${child.label ?? ""}:${child.color ?? ""}:${collapsed ? "c" : "e"}:${activePath ? "a" : "-"}:${singleBarPaneCount(ctx, childId, countMemo)}:{${singleBarSignature(ctx, child, activePane, countMemo)}}`;
    })
    .join("|");
  return `${pipe.id}:${pipe.label ?? ""}:${pipe.color ?? ""}:${children}`;
}

export function syncSingleTabsBar(
  ctx: SingleTabsContext,
  record: SingleTabsRecord,
  pipe: Pipe,
  activePane: PaneId | null,
  settingsOpen: boolean,
): void {
  if (!record.strip) return;
  const countMemo = new Map<NodeId, number>();
  const key = `single|${ctx.i18nRevision()}|${settingsOpen ? "1" : "0"}|${activePane ?? ""}|${singleBarSignature(ctx, pipe, activePane, countMemo)}`;
  if (record.stripKey === key && record.strip.childElementCount > 0) return;
  const prevTabs = record.strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs");
  const vertical = stripAxis(record.el.dataset.stripPosition) === "y";
  const scrollLeft = prevTabs ? (vertical ? prevTabs.scrollTop : prevTabs.scrollLeft) : 0;
  const prevActive = record.stripActive;
  // Preserve keyboard focus across a strip rebuild (activation/toggle/drag).
  const prevFocus = ctx.activeElement();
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
  record.strip.setAttribute("aria-label", ctx.t("dom.strip.group.treeAriaLabel"));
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
      ...(settingsOpen ? { "aria-controls": ctx.settingsDomId(record.id) } : {}),
      title: ctx.t("dom.strip.settingsTab.title", { label: labelText }),
      "data-pipe-id": record.id,
      "data-settings-tab": "true",
      "aria-label": ctx.t("dom.strip.settingsTab.ariaLabel", { label: labelText }),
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
    const childNode = ctx.doc().nodes[childId];
    if (!childNode) return null;
    const title = nodeDisplayTitle(ctx.doc(), childId);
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
    renderStripChipContent(proxy ? undefined : ctx.renderStripChip, record.stripCleanups, childNode, {
      chip: leaf,
      pipeId: parentPipeId,
      title,
      active,
    });
    leafCache.set(cacheKey, leaf);
    return leaf;
  };

  const makeGroup = (
    groupPipeId: NodeId,
    parentPipeId: NodeId,
    depth: number,
  ): HTMLElement | null => {
    const pendingToggle = ctx.pendingToggle();
    const groupPipe = ctx.doc().nodes[groupPipeId];
    if (!groupPipe || groupPipe.kind !== "pipe") return null;
    const collapsed = ctx.collapsed.has(groupPipeId);
    const activePath = singleBarGroupPath(ctx, groupPipe, activePane);
    const groupLabel = groupPipe.label ?? groupPipeId;
    const count = singleBarPaneCount(ctx, groupPipeId, countMemo);
    const headLabel = ctx.t(
      activePath ? "dom.strip.group.ariaLabelActive" : "dom.strip.group.ariaLabel",
      { label: groupLabel, count },
    );
    const groupDomId = `nl-single-group-${ctx.instanceId}-${++ctx.singleBarGroupSeq}`;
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
        ...(pendingToggle?.pipeId === groupPipeId
          ? { "data-single-tab-animate": pendingToggle.collapsed ? "collapse" : "expand" }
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
        title: ctx.t(collapsed ? "dom.strip.group.expandTitle" : "dom.strip.group.collapseTitle", {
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
        const pos = findNodePosition(ctx.doc(), activePane);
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
      const child = ctx.doc().nodes[childId];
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
    const child = ctx.doc().nodes[childId];
    if (!child) continue;
    if (child.kind === "pipe") {
      const group = makeGroup(childId, record.id, 1);
      if (group) tabs.appendChild(group);
    } else {
      const leaf = makeLeaf(childId, record.id);
      if (leaf) tabs.appendChild(leaf);
    }
  }
  ctx.clearPendingToggle();

  const add = el("button", {
    className: "nl-pipe-strip-add",
    text: "+",
    attrs: {
      type: "button",
      title: ctx.t("dom.strip.addPane.title"),
      "data-pipe-id": record.id,
      "aria-label": ctx.t("dom.strip.addPane.label"),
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
    ctx.scheduleReveal(record.id);
  }
  ctx.scheduleStripOverflow(record.id);
}
