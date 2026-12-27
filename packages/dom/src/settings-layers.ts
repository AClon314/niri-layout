/**
 * Pipe-scoped Layers Manager pane rendered inside every pipe's settings panel.
 *
 * Strictly scoped to the owning pipe (`recordId`) and its descendants. Uses the
 * shared lazy tree helpers (`collectLazyTreePage` → core `iterateLayoutTree` +
 * `takeTreePage`) and cancellable async search results managed by the settings
 * panel. Every mutation goes through undoable core `LayoutCommand`s.
 */
import {
  createPane,
  createStack,
  isStackItemVisible,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type NodeId,
  type StackItem,
  type StackNode,
} from "@niri-layout/core";
import { el } from "./dom.ts";
import type { SettingsTranslate } from "./settings-ui.ts";
import {
  collectLazyTreePage,
  type AsyncTreeSearchResult,
  type LazyTreeState,
} from "./tree-view.ts";

export interface SettingsLayersSearchSnapshot {
  query: string;
  pending: boolean;
  result: AsyncTreeSearchResult | null;
}

export interface SettingsLayersModel {
  rows: ReturnType<typeof collectLazyTreePage>["rows"];
  hasMore: boolean;
  activePathKeys: Set<string>;
  searching: boolean;
  hasAnyStack: boolean;
}

function scopedHasStack(doc: LayoutDoc, pipeId: NodeId, showHidden: boolean): boolean {
  const queue: NodeId[] = [pipeId];
  const seen = new Set<NodeId>();
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (!showHidden && id.startsWith("_")) continue;
    const node = doc.nodes[id];
    if (!node) continue;
    if (node.kind === "stack") return true;
    if (node.kind === "pipe") {
      for (const childId of node.children) queue.push(childId);
    } else if (node.kind === "pane" && node.stackId) {
      if (showHidden || !node.stackId.startsWith("_")) {
        const stack = doc.nodes[node.stackId];
        if (stack?.kind === "stack") return true;
      }
    }
  }
  return false;
}

export function collectSettingsLayersModel(
  doc: LayoutDoc,
  pipeId: NodeId,
  state: LazyTreeState,
  showHidden: boolean,
  search: SettingsLayersSearchSnapshot | undefined,
): SettingsLayersModel {
  const query = state.query.trim();
  const searching = query.length > 0 && search?.pending === true;
  if (query.length > 0) {
    return {
      rows: search?.result?.matches ?? [],
      hasMore: false,
      activePathKeys: new Set<string>(),
      searching,
      hasAnyStack: scopedHasStack(doc, pipeId, showHidden),
    };
  }
  const page = collectLazyTreePage(doc, { kind: "pipe-layers", pipeId }, state, {
    showHidden,
  });
  return {
    rows: page.rows,
    hasMore: page.hasMore,
    activePathKeys: page.activePathKeys,
    searching: false,
    hasAnyStack: scopedHasStack(doc, pipeId, showHidden),
  };
}

/** Stable metadata tokens for the settings re-render key. */
export function settingsLayersDetailTokens(doc: LayoutDoc, rows: readonly { kind: string; id: string; stackId?: NodeId; label: string }[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    if (row.kind === "stack") {
      const stack = doc.nodes[row.id];
      if (stack?.kind === "stack") {
        out.push(
          `stack:${row.id}|${row.label}|${stack.items.length}|${stack.activeItemId ?? ""}`,
        );
      }
      continue;
    }
    if (row.kind !== "stack-item" || !row.stackId) continue;
    const stack = doc.nodes[row.stackId];
    if (stack?.kind !== "stack") continue;
    const item = stack.items.find((entry) => entry.id === row.id);
    if (!item) continue;
    out.push(
      `item:${row.stackId}:${row.id}|${row.label}|${item.visible !== false}|${resolveStackItemOpacity(item)}|${resolveStackItemPointerEvents(item)}|${resolveStackItemFollow(item)}`,
    );
  }
  return out;
}

export function stackItemOf(
  doc: LayoutDoc,
  stackId: NodeId | undefined,
  itemId: string,
): { stack: StackNode; item: StackItem; index: number } | null {
  if (!stackId) return null;
  const stack = doc.nodes[stackId];
  if (!stack || stack.kind !== "stack") return null;
  const index = stack.items.findIndex((entry) => entry.id === itemId);
  if (index < 0) return null;
  return { stack, item: stack.items[index]!, index };
}

function uniqueNodeId(doc: LayoutDoc, prefix: string): NodeId {
  let n = 1;
  while (doc.nodes[`${prefix}-${n}`]) n += 1;
  return `${prefix}-${n}`;
}

function uniqueItemId(doc: LayoutDoc, stack: StackNode, prefix: string): string {
  let n = 1;
  while (
    stack.items.some((entry) => entry.id === `${prefix}-${n}`) ||
    doc.nodes[`${prefix}-${n}`]
  ) {
    n += 1;
  }
  return `${prefix}-${n}`;
}

/** Plan insertion of an empty scoped StackNode into `pipeId`. */
export function planAddScopedStack(
  doc: LayoutDoc,
  pipeId: NodeId,
  t: SettingsTranslate,
): { command: LayoutCommand; stackId: NodeId } | null {
  const pipe = doc.nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return null;
  const stackId = uniqueNodeId(doc, "stack");
  const stack = createStack(stackId, [], {
    label: t("dom.settings.layers.newStackLabel"),
  });
  const command: LayoutCommand = {
    type: "insert-stack",
    parentId: pipeId,
    stack,
  };
  if (validateCommand(doc, command) !== null) return null;
  return { command, stackId };
}

/** Plan attaching an empty overlay StackNode to a pane (`Pane.stackId`). */
export function planAttachOverlayStack(
  doc: LayoutDoc,
  paneId: NodeId,
  t: SettingsTranslate,
): { command: LayoutCommand; stackId: NodeId } | null {
  const pane = doc.nodes[paneId];
  if (!pane || pane.kind !== "pane") return null;
  if (pane.stackId !== undefined) return null;
  const stackId = uniqueNodeId(doc, "overlay");
  const stack = createStack(stackId, [], {
    label: t("dom.settings.layers.overlayStackLabel"),
  });
  const command: LayoutCommand = {
    type: "insert-stack",
    parentId: paneId,
    stack,
  };
  if (validateCommand(doc, command) !== null) return null;
  return { command, stackId };
}

/** Plan adding a fresh overlay pane item to `stackId`. */
export function planAddStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  t: SettingsTranslate,
): { command: LayoutCommand; paneId: NodeId; itemId: string } | null {
  const stack = doc.nodes[stackId];
  if (!stack || stack.kind !== "stack") return null;
  const paneId = uniqueNodeId(doc, "stack-pane");
  const itemId = uniqueItemId(doc, stack, "stack-item");
  const pane = createPane({
    id: paneId,
    title: t("dom.settings.layers.newItemTitle"),
  });
  const command: LayoutCommand = {
    type: "insert-stack-item",
    stackId,
    item: { id: itemId, nodeId: paneId },
    nodes: { [paneId]: pane },
  };
  if (validateCommand(doc, command) !== null) return null;
  return { command, paneId, itemId };
}

/** Plan moving a stack item one step in visual tree order (`+1` = up/top). */
export function planMoveStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  itemId: string,
  direction: 1 | -1,
): LayoutCommand | null {
  const entry = stackItemOf(doc, stackId, itemId);
  if (!entry) return null;
  const target = Math.max(
    0,
    Math.min(entry.stack.items.length - 1, entry.index + direction),
  );
  if (target === entry.index) return null;
  const command: LayoutCommand = {
    type: "move-stack-item",
    stackId,
    itemId,
    index: target,
  };
  if (validateCommand(doc, command) !== null) return null;
  return command;
}

export interface RenderSettingsLayersOptions {
  doc: LayoutDoc;
  pipeId: NodeId;
  model: SettingsLayersModel;
  showHidden: boolean;
  query: string;
  search: SettingsLayersSearchSnapshot | undefined;
  t: SettingsTranslate;
}

function isRowStackCheck(doc: LayoutDoc, id: NodeId): boolean {
  const node = doc.nodes[id];
  return node?.kind === "stack";
}

export function renderSettingsLayersPane(
  slot: HTMLElement,
  options: RenderSettingsLayersOptions,
): void {
  const { doc, model, showHidden, query, search, t } = options;
  const head = el("div", { className: "nl-settings-layers-head" });
  const searchInput = el("input", {
    className: "nl-pipe-settings-field-control nl-settings-layers-search",
    attrs: {
      type: "search",
      placeholder: t("dom.settings.layers.searchPlaceholder"),
      "aria-label": t("dom.settings.layers.searchAria"),
      spellcheck: "false",
      autocomplete: "off",
      "data-settings-layers-search": "true",
    },
  }) as HTMLInputElement;
  searchInput.value = query;
  const showHiddenLabel = el("label", {
    className: "nl-pipe-settings-show-hidden nl-settings-layers-show-hidden",
  });
  const showHiddenInput = el("input", {
    attrs: {
      type: "checkbox",
      "data-settings-layers-show-hidden": "true",
      "aria-label": t("dom.settings.layers.showHiddenAria"),
    },
  }) as HTMLInputElement;
  showHiddenInput.checked = showHidden;
  showHiddenLabel.append(
    showHiddenInput,
    el("span", { text: t("dom.settings.layers.showHidden") }),
  );
  const addStack = el("button", {
    className: "nl-pipe-settings-btn nl-settings-layers-add",
    text: t("dom.settings.layers.addStack"),
    attrs: {
      type: "button",
      "data-settings-layers-add-stack": "true",
      title: t("dom.settings.layers.addStackTitle"),
      "aria-label": t("dom.settings.layers.addStackTitle"),
    },
  });
  head.append(searchInput, showHiddenLabel, addStack);
  slot.appendChild(head);

  const trimmedQuery = query.trim();
  if (trimmedQuery.length > 0) {
    const statusText =
      model.searching
        ? t("dom.settings.tree.searching")
        : search?.result?.truncated
          ? t("dom.settings.tree.searchTruncated", { count: model.rows.length })
          : t("dom.settings.tree.resultCount", { count: model.rows.length });
    slot.appendChild(
      el("div", {
        className: "nl-pipe-settings-tree-status nl-settings-layers-status",
        text: statusText,
        attrs: { "data-settings-layers-status": "true" },
      }),
    );
  }
  if (trimmedQuery.length === 0 && !model.hasAnyStack) {
    slot.appendChild(
      el("div", {
        className: "nl-pipe-settings-empty nl-settings-layers-empty",
        text: t("dom.settings.layers.empty"),
        attrs: { "data-settings-layers-empty": "true" },
      }),
    );
  }

  const list = el("div", {
    className: "nl-pipe-settings-list nl-pipe-settings-tree nl-settings-layers-list",
    attrs: { role: "list", "aria-label": t("dom.settings.layers.treeAriaLabel") },
  });
  if (model.rows.length === 0 && trimmedQuery.length > 0) {
    list.appendChild(
      el("div", {
        className: "nl-pipe-settings-empty",
        text: t("dom.settings.tree.noMatches"),
      }),
    );
  }
  const mini = (
    text: string,
    attrs: Record<string, string>,
    disabled = false,
  ): HTMLButtonElement => {
    const button = el("button", {
      className: "nl-pipe-settings-btn nl-settings-layers-mini",
      text,
      attrs: { type: "button", ...attrs },
    }) as HTMLButtonElement;
    button.disabled = disabled;
    return button;
  };

  for (const row of model.rows) {
    const rowEl = el("div", {
      className:
        "nl-pipe-settings-row nl-pipe-settings-tree-row nl-settings-layers-row" +
        ` is-${row.kind}` +
        (row.activePath || row.active ? " is-active-path" : "") +
        (row.hiddenPrefix ? " is-hidden-prefix" : "") +
        (!row.closeable || !row.ungroupable ? " is-protected" : ""),
      attrs: {
        role: "listitem",
        "data-settings-layers-row": row.key,
        "data-settings-layers-id": row.id,
        "data-settings-layers-kind": row.kind,
        "data-settings-layers-depth": String(row.depth),
        ...(row.stackId !== undefined ? { "data-settings-layers-stack": row.stackId } : {}),
        ...(row.paneId !== undefined ? { "data-settings-layers-pane": row.paneId } : {}),
        ...(row.hiddenPrefix ? { "data-hidden-prefix": "true" } : {}),
      },
    });
    rowEl.style.setProperty("--_nl-settings-tree-depth", String(row.depth));
    if (row.hasChildren) {
      const toggle = mini(
        row.expanded ? "▾" : "▸",
        {
          "data-settings-layers-toggle": row.id,
          "data-settings-layers-key": row.key,
          "aria-expanded": row.expanded ? "true" : "false",
          "aria-label": t(
            row.expanded
              ? "dom.settings.rows.collapseGroupAria"
              : "dom.settings.rows.expandGroupAria",
            { title: row.label },
          ),
        },
      );
      toggle.className = "nl-pipe-settings-tree-toggle";
      rowEl.appendChild(toggle);
    } else {
      rowEl.appendChild(
        el("span", {
          className: "nl-pipe-settings-tree-spacer",
          attrs: { "aria-hidden": "true" },
        }),
      );
    }
    const badgeKey =
      row.kind === "stack"
        ? "dom.settings.rows.badgeStack"
        : row.kind === "stack-item"
          ? "dom.settings.rows.badgeItem"
          : row.kind === "pane"
            ? "dom.settings.rows.badgePane"
            : row.kind === "pipe"
              ? "dom.settings.rows.badgeGroup"
              : "dom.settings.rows.badgeLayer";
    rowEl.append(
      el("span", {
        className: "nl-pipe-settings-badge",
        text: t(badgeKey),
      }),
      el("span", {
        className: "nl-pipe-settings-name",
        text: row.label,
        attrs: { title: row.label },
      }),
    );
    if (row.hiddenPrefix) {
      rowEl.appendChild(
        el("span", {
          className: "nl-pipe-settings-badge is-hidden-prefix",
          text: t("dom.settings.rows.badgeHidden"),
        }),
      );
    }
    const controls = el("div", { className: "nl-settings-layers-controls" });

    if (row.kind === "stack" && isRowStackCheck(doc, row.id)) {
      controls.append(
        mini("+", {
          "data-settings-layers-action": "add-item",
          "data-settings-layers-target": row.id,
          "aria-label": t("dom.settings.layers.actions.addItem", { title: row.label }),
          title: t("dom.settings.layers.actions.addItem", { title: row.label }),
        }),
        mini(
          "×",
          {
            "data-settings-layers-action": "remove-stack",
            "data-settings-layers-target": row.id,
            "aria-label": t("dom.settings.layers.actions.removeStack", { title: row.label }),
            title: t("dom.settings.layers.actions.removeStack", { title: row.label }),
          },
          !row.ungroupable ||
            validateCommand(doc, { type: "remove-stack", stackId: row.id }) !== null,
        ),
      );
    } else if (row.kind === "stack-item" && row.stackId) {
      const entry = stackItemOf(doc, row.stackId, row.id);
      if (entry) {
        const { stack, item, index } = entry;
        const visible = isStackItemVisible(item);
        const locked = resolveStackItemPointerEvents(item) === "none";
        const follow = resolveStackItemFollow(item);
        const opacity = resolveStackItemOpacity(item);
        const base = {
          "data-settings-layers-stack": row.stackId,
          "data-settings-layers-item": row.id,
        };
        controls.append(
          mini(
            visible ? "◉" : "○",
            {
              ...base,
              "data-settings-layers-action": "toggle-visible",
              "aria-pressed": visible ? "true" : "false",
              "aria-label": t(
                visible
                  ? "dom.settings.layers.actions.hide"
                  : "dom.settings.layers.actions.show",
                { title: row.label },
              ),
              title: t(
                visible
                  ? "dom.settings.layers.actions.hide"
                  : "dom.settings.layers.actions.show",
                { title: row.label },
              ),
            },
          ),
          mini(
            locked ? "🔒" : "🔓",
            {
              ...base,
              "data-settings-layers-action": "toggle-lock",
              "aria-pressed": locked ? "true" : "false",
              "aria-label": t(
                locked
                  ? "dom.settings.layers.actions.unlock"
                  : "dom.settings.layers.actions.lock",
                { title: row.label },
              ),
              title: t(
                locked
                  ? "dom.settings.layers.actions.unlock"
                  : "dom.settings.layers.actions.lock",
                { title: row.label },
              ),
            },
          ),
          mini(
            follow ? "⇉" : "⇢",
            {
              ...base,
              "data-settings-layers-action": "toggle-follow",
              "aria-pressed": follow ? "true" : "false",
              "aria-label": t(
                follow
                  ? "dom.settings.layers.actions.unfollow"
                  : "dom.settings.layers.actions.follow",
                { title: row.label },
              ),
              title: t(
                follow
                  ? "dom.settings.layers.actions.unfollow"
                  : "dom.settings.layers.actions.follow",
                { title: row.label },
              ),
            },
          ),
          el("span", {
            className: "nl-settings-layers-opacity",
            text: `${Math.round(opacity * 100)}%`,
            attrs: {
              "data-settings-layers-opacity": `${row.stackId}:${row.id}`,
              "aria-label": t("dom.settings.layers.actions.opacity", { title: row.label }),
              title: t("dom.settings.layers.actions.opacity", { title: row.label }),
            },
          }),
          mini("-", {
            ...base,
            "data-settings-layers-action": "opacity-down",
            "aria-label": t("dom.settings.layers.actions.opacityDown", { title: row.label }),
            title: t("dom.settings.layers.actions.opacityDown", { title: row.label }),
          }),
          mini("+", {
            ...base,
            "data-settings-layers-action": "opacity-up",
            "aria-label": t("dom.settings.layers.actions.opacityUp", { title: row.label }),
            title: t("dom.settings.layers.actions.opacityUp", { title: row.label }),
          }),
          mini(
            "↑",
            {
              ...base,
              "data-settings-layers-action": "move-up",
              "aria-label": t("dom.settings.layers.actions.moveUp", { title: row.label }),
              title: t("dom.settings.layers.actions.moveUp", { title: row.label }),
            },
            index >= stack.items.length - 1,
          ),
          mini(
            "↓",
            {
              ...base,
              "data-settings-layers-action": "move-down",
              "aria-label": t("dom.settings.layers.actions.moveDown", { title: row.label }),
              title: t("dom.settings.layers.actions.moveDown", { title: row.label }),
            },
            index <= 0,
          ),
          mini(
            "×",
            {
              ...base,
              "data-settings-layers-action": "remove-item",
              "aria-label": t("dom.settings.layers.actions.removeItem", { title: row.label }),
              title: t("dom.settings.layers.actions.removeItem", { title: row.label }),
            },
            !row.closeable,
          ),
        );
      }
    } else if (row.kind === "pane") {
      const pane = doc.nodes[row.id];
      if (pane?.kind === "pane") {
        if (pane.stackId) {
          controls.appendChild(
            mini("◈", {
              "data-settings-layers-action": "expand-overlay",
              "data-settings-layers-target": pane.stackId,
              "data-settings-layers-pane": row.id,
              "aria-label": t("dom.settings.layers.actions.expandOverlay", {
                title: row.label,
              }),
              title: t("dom.settings.layers.actions.expandOverlay", {
                title: row.label,
              }),
            }),
          );
        } else {
          controls.appendChild(
            mini("◈", {
              "data-settings-layers-action": "attach-stack",
              "data-settings-layers-target": row.id,
              "aria-label": t("dom.settings.layers.actions.attachOverlay", {
                title: row.label,
              }),
              title: t("dom.settings.layers.actions.attachOverlay", {
                title: row.label,
              }),
            }),
          );
        }
      }
    }
    if (controls.childElementCount > 0) rowEl.appendChild(controls);
    list.appendChild(rowEl);
  }
  slot.appendChild(list);

  if (trimmedQuery.length === 0 && model.hasMore) {
    slot.appendChild(
      el("button", {
        className: "nl-pipe-settings-btn nl-settings-layers-more",
        text: t("dom.settings.tree.loadMore"),
        attrs: {
          type: "button",
          "data-settings-layers-more": "true",
          "aria-label": t("dom.settings.tree.loadMore"),
        },
      }),
    );
  }
}
