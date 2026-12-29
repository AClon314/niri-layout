/**
 * Lightweight zero-Pipe global layer manager (`mountStackLayerManager`).
 *
 * Renders a compact, dependency-free DOM list/tree on top of the stack-kernel
 * data source (`createStackLayerManagerDataSource`). All mutations are planned
 * with the stack planners and handed to the host `commit` callback.
 */
import {
  createStackLayerManagerDataSource,
  getLayer,
  getStack,
  isHiddenId,
  isLayerVisible,
  planDeleteStackLayer,
  planDuplicateStackLayer,
  planNewStackLayer,
  type LayerId,
  type LayoutDoc,
  type StackCommand,
  type StackLayerManagerRow,
  type StackItem,
} from "@niri-layout/core/stack";

const DEFAULT_PAGE_SIZE = 60;

export interface StackLayerManagerOptions {
  getDoc: () => LayoutDoc;
  commit: (commands: readonly StackCommand[]) => void;
  onSelectLayer?: (layerId: LayerId) => void;
  showHidden?: boolean;
  pageSize?: number;
}

export interface StackLayerManagerHandle {
  readonly element: HTMLElement;
  update(doc?: LayoutDoc): void;
  destroy(): void;
}

interface RenameState {
  layerId: LayerId;
  input: HTMLInputElement;
}

interface ItemRenameState {
  stackId: string;
  itemId: LayerId;
  input: HTMLInputElement;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function normalizeLayerName(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function closestElement(target: EventTarget | null, selector: string): HTMLElement | null {
  if (!target) return null;
  const candidate = target as { closest?: (sel: string) => unknown };
  if (typeof candidate.closest !== "function") return null;
  return ((candidate.closest(selector) as HTMLElement | null) ?? null);
}

function stop(event: Event): void {
  (event as unknown as { stopPropagation?: () => void }).stopPropagation?.();
}

function prevent(event: Event): void {
  (event as unknown as { preventDefault?: () => void }).preventDefault?.();
}

function getStackItem(doc: LayoutDoc, stackId: string, itemId: LayerId): StackItem | null {
  const stack = getStack(doc, stackId);
  return stack?.items.find((item) => item.id === itemId) ?? null;
}

export function mountStackLayerManager(
  container: HTMLElement,
  options: StackLayerManagerOptions,
): StackLayerManagerHandle {
  const ownerDoc = container.ownerDocument ?? document;
  const dataSource = createStackLayerManagerDataSource(options.getDoc);
  const pageSize =
    typeof options.pageSize === "number" &&
    Number.isFinite(options.pageSize) &&
    options.pageSize > 0
      ? Math.max(1, Math.floor(options.pageSize))
      : DEFAULT_PAGE_SIZE;
  const showHidden = options.showHidden === true;

  let selectedLayerId: LayerId | null = null;
  let userSelected = false;
  let pageLimit = pageSize;
  let query = "";
  let destroyed = false;
  const expandedKeys = new Set<string>();
  const manuallyCollapsed = new Set<string>();
  let renaming: RenameState | null = null;
  let renamingItem: ItemRenameState | null = null;
  const rowEls = new Map<string, HTMLElement>();

  container.classList.add("stack-layer-manager");
  container.replaceChildren();

  const searchInput = createEl(ownerDoc, "input", "stack-layer-search");
  searchInput.type = "search";
  searchInput.spellcheck = false;
  searchInput.autocomplete = "off";
  searchInput.placeholder = "Search layers…";
  searchInput.setAttribute("aria-label", "Search layers");
  searchInput.setAttribute("data-layers-search", "true");

  const toolbar = createEl(ownerDoc, "div", "stack-layer-toolbar");
  toolbar.appendChild(searchInput);

  const list = createEl(ownerDoc, "div", "stack-layer-list");
  list.setAttribute("role", "list");
  list.setAttribute("data-layers-list", "true");

  const footer = createEl(ownerDoc, "footer", "stack-layer-footer");
  const makeActionButton = (
    action: string,
    glyph: string,
    label: string,
    className: string,
  ): HTMLButtonElement => {
    const button = createEl(ownerDoc, "button", className, glyph);
    button.type = "button";
    button.setAttribute("data-layer-action", action);
    button.setAttribute("aria-label", label);
    button.title = label;
    footer.appendChild(button);
    return button;
  };
  makeActionButton("new", "+", "New layer", "stack-layer-action stack-layer-new");
  const duplicateButton = makeActionButton(
    "duplicate",
    "⧉",
    "Duplicate layer",
    "stack-layer-action stack-layer-duplicate",
  );
  const deleteButton = makeActionButton(
    "delete",
    "×",
    "Delete layer",
    "stack-layer-action stack-layer-delete",
  );

  container.append(toolbar, list, footer);

  function docNow(): LayoutDoc {
    return options.getDoc();
  }

  function commitCommands(commands: readonly StackCommand[]): void {
    if (commands.length === 0) return;
    options.commit(commands);
  }

  function planAndCommit(
    action: Parameters<typeof dataSource.planAction>[0],
  ): boolean {
    const plan = dataSource.planAction(action);
    if (!plan || plan.commands.length === 0) return false;
    commitCommands(plan.commands);
    return true;
  }

  function listedLayers(doc: LayoutDoc) {
    return doc.layers.filter((layer) => showHidden || !isHiddenId(layer.id));
  }

  function resolveSelection(doc: LayoutDoc): LayerId | null {
    const listed = listedLayers(doc);
    if (selectedLayerId && listed.some((layer) => layer.id === selectedLayerId)) {
      return selectedLayerId;
    }
    if (!userSelected) {
      const active = listed.find((layer) => layer.id === doc.activeLayerId);
      if (active) return active.id;
    }
    return listed.at(-1)?.id ?? null;
  }

  function pruneExpandedKeys(doc: LayoutDoc): void {
    for (const key of [...expandedKeys]) {
      if (key.startsWith("layer:")) {
        const id = key.slice("layer:".length);
        if (!doc.layers.some((layer) => layer.id === id)) expandedKeys.delete(key);
      } else if (key.startsWith("node:")) {
        const id = key.slice("node:".length);
        if (!doc.nodes[id]) expandedKeys.delete(key);
      } else if (key.startsWith("stack-item:")) {
        const [, stackId, itemId] = key.split(":");
        if (stackId && itemId) {
          const stack = getStack(doc, stackId);
          if (!stack?.items.some((item) => item.id === itemId)) expandedKeys.delete(key);
        }
      }
    }
    for (const key of [...manuallyCollapsed]) {
      if (key.startsWith("layer:")) {
        const id = key.slice("layer:".length);
        if (!doc.layers.some((layer) => layer.id === id)) manuallyCollapsed.delete(key);
      } else if (key.startsWith("node:")) {
        const id = key.slice("node:".length);
        if (!doc.nodes[id]) manuallyCollapsed.delete(key);
      }
    }
  }

  function autoExpandStackLayers(doc: LayoutDoc): void {
    for (const layer of listedLayers(doc)) {
      const root = doc.nodes[layer.rootId];
      if (!root || root.kind !== "stack") continue;
      const layerKey = `layer:${layer.id}`;
      if (!manuallyCollapsed.has(layerKey)) expandedKeys.add(layerKey);
      const nodeKey = `node:${root.id}`;
      if (!manuallyCollapsed.has(nodeKey)) expandedKeys.add(nodeKey);
    }
  }

  function selectLayer(layerId: LayerId, activate: boolean): void {
    const doc = docNow();
    const layer = getLayer(doc, layerId);
    if (!layer) return;
    selectedLayerId = layerId;
    userSelected = true;
    options.onSelectLayer?.(layerId);
    if (activate) {
      planAndCommit({ type: "activateLayer", layerId });
    }
    sync();
  }

  function toggleLayerVisibility(layerId: LayerId): void {
    const doc = docNow();
    const layer = getLayer(doc, layerId);
    if (!layer) return;
    const visible = isLayerVisible(layer);
    if (planAndCommit({ type: "setLayerVisible", layerId, visible: !visible })) sync();
  }

  function toggleLayerLock(layerId: LayerId): void {
    const doc = docNow();
    const layer = getLayer(doc, layerId);
    if (!layer) return;
    const locked = layer.pointerEvents === "none";
    if (
      planAndCommit({
        type: "setLayerPointerEvents",
        layerId,
        pointerEvents: locked ? "auto" : "none",
      })
    ) {
      sync();
    }
  }

  function toggleItemVisibility(stackId: string, itemId: LayerId): void {
    const item = getStackItem(docNow(), stackId, itemId);
    if (!item) return;
    const visible = item.visible !== false;
    if (planAndCommit({ type: "setStackItem", stackId, itemId, visible: !visible })) {
      sync();
    }
  }

  function toggleItemLock(stackId: string, itemId: LayerId): void {
    const item = getStackItem(docNow(), stackId, itemId);
    if (!item) return;
    const locked = item.pointerEvents === "none";
    if (
      planAndCommit({
        type: "setStackItem",
        stackId,
        itemId,
        pointerEvents: locked ? "auto" : "none",
      })
    ) {
      sync();
    }
  }

  function finishRename(commit: boolean): void {
    const state = renaming;
    if (!state) return;
    renaming = null;
    const raw = state.input.value;
    if (commit) {
      const doc = docNow();
      const layer = getLayer(doc, state.layerId);
      if (layer) {
        let nextName = normalizeLayerName(raw);
        if (layer.name === undefined && nextName === layer.id) nextName = null;
        if (nextName !== (layer.name ?? null)) {
          planAndCommit({ type: "renameLayer", layerId: state.layerId, name: nextName });
        }
      }
    }
    sync();
  }

  function startRename(layerId: LayerId): void {
    const doc = docNow();
    const layer = getLayer(doc, layerId);
    if (!layer) return;
    if (renaming) finishRename(true);
    if (renamingItem) finishItemRename(true);
    const rowEl = rowEls.get(`layer:${layerId}`);
    if (!rowEl) return;
    const slot =
      rowEl.querySelector<HTMLElement>(".stack-layer-name-slot") ??
      rowEl.querySelector<HTMLElement>(".stack-layer-name");
    if (!slot) return;
    const input = createEl(ownerDoc, "input", "layer-rename-input stack-layer-rename-input");
    input.type = "text";
    input.spellcheck = false;
    const display = layer.name ?? layer.id;
    input.value = display;
    input.placeholder = layer.id;
    input.setAttribute("aria-label", `Rename ${display}`);
    input.addEventListener("keydown", (event) => {
      stop(event);
      const key = (event as KeyboardEvent).key;
      if (key === "Enter") {
        prevent(event);
        finishRename(true);
      } else if (key === "Escape") {
        prevent(event);
        finishRename(false);
      }
    });
    input.addEventListener("blur", () => {
      if (renaming?.input === input) finishRename(true);
    });
    renaming = { layerId, input };
    rowEl.classList.add("is-renaming");
    slot.replaceChildren(input);
    try {
      input.focus();
      input.select?.();
    } catch {
      // focus support is host dependent
    }
  }

  function finishItemRename(commit: boolean): void {
    const state = renamingItem;
    if (!state) return;
    renamingItem = null;
    if (commit) {
      const item = getStackItem(docNow(), state.stackId, state.itemId);
      if (item) {
        let nextName = normalizeLayerName(state.input.value);
        if (item.name === undefined && nextName === state.itemId) nextName = null;
        if (nextName !== (item.name ?? null)) {
          planAndCommit({
            type: "setStackItem",
            stackId: state.stackId,
            itemId: state.itemId,
            name: nextName,
          });
        }
      }
    }
    sync();
  }

  function startItemRename(stackId: string, itemId: LayerId): void {
    const doc = docNow();
    const item = getStackItem(doc, stackId, itemId);
    if (!item) return;
    if (renaming) finishRename(true);
    if (renamingItem) finishItemRename(true);
    const rowEl = rowEls.get(`stack-item:${stackId}:${itemId}`);
    if (!rowEl) return;
    const slot = rowEl.querySelector<HTMLElement>(".stack-layer-name-slot");
    if (!slot) return;
    const input = createEl(ownerDoc, "input", "layer-rename-input stack-layer-rename-input");
    input.type = "text";
    input.spellcheck = false;
    const display = item.name ?? item.id;
    input.value = display;
    input.placeholder = item.id;
    input.setAttribute("aria-label", `Rename ${display}`);
    input.addEventListener("keydown", (event) => {
      stop(event);
      const key = (event as KeyboardEvent).key;
      if (key === "Enter") {
        prevent(event);
        finishItemRename(true);
      } else if (key === "Escape") {
        prevent(event);
        finishItemRename(false);
      }
    });
    input.addEventListener("blur", () => {
      if (renamingItem?.input === input) finishItemRename(true);
    });
    renamingItem = { stackId, itemId, input };
    rowEl.classList.add("is-renaming");
    slot.replaceChildren(input);
    try {
      input.focus();
      input.select?.();
    } catch {
      // focus support is host dependent
    }
  }

  function createActionButton(
    glyph: string,
    action: string,
    label: string,
    pressed: boolean,
    className: string,
  ): HTMLButtonElement {
    const button = createEl(ownerDoc, "button", `stack-layer-icon ${className}`, glyph);
    button.type = "button";
    button.setAttribute("data-layer-action", action);
    button.setAttribute("aria-pressed", String(pressed));
    button.setAttribute("aria-label", label);
    button.title = label;
    return button;
  }

  function createRow(row: StackLayerManagerRow, doc: LayoutDoc): HTMLElement {
    const rowEl = createEl(
      ownerDoc,
      "div",
      `stack-layer-row is-${row.kind}` +
        (row.selected ? " is-selected" : "") +
        (row.active ? " is-active" : "") +
        (row.visible ? "" : " is-hidden") +
        (row.hiddenPrefix ? " is-hidden-prefix" : ""),
    );
    rowEl.setAttribute("role", "listitem");
    rowEl.setAttribute("data-layer-row-key", row.key);
    rowEl.setAttribute("data-layer-kind", row.kind);
    rowEl.setAttribute("data-layer-depth", String(row.depth));
    rowEl.setAttribute("data-row-id", row.id);
    rowEl.dataset.treeKey = row.key;
    rowEl.dataset.treeKind = row.kind;
    rowEl.dataset.nodeId = row.paneId ?? row.stackId ?? row.id;
    rowEl.style.paddingLeft = `${4 + row.depth * 12}px`;
    if (row.layerId) rowEl.setAttribute("data-owner-layer-id", row.layerId);
    if (row.kind === "layer") {
      rowEl.setAttribute("data-layer-id", row.id);
    } else if (row.kind === "stack") {
      rowEl.setAttribute("data-stack-id", row.id);
    } else if (row.kind === "stack-item") {
      if (row.stackId) rowEl.setAttribute("data-stack-id", row.stackId);
      rowEl.setAttribute("data-stack-item-id", row.id);
    } else if (row.kind === "pane") {
      rowEl.setAttribute("data-pane-id", row.id);
      rowEl.setAttribute("data-node-id", row.id);
    }

    const toggle = createEl(
      ownerDoc,
      "button",
      "stack-layer-toggle",
      row.hasChildren ? (row.expanded ? "▾" : "▸") : "",
    );
    toggle.type = "button";
    toggle.setAttribute("data-layer-tree-toggle", row.key);
    if (row.hasChildren) {
      toggle.setAttribute("aria-expanded", String(row.expanded));
      toggle.setAttribute("aria-label", row.expanded ? "Collapse" : "Expand");
    } else {
      toggle.disabled = true;
      toggle.setAttribute("aria-hidden", "true");
    }
    rowEl.appendChild(toggle);

    if (row.kind === "layer") {
      const layer = getLayer(doc, row.id);
      const visible = layer ? isLayerVisible(layer) : row.visible;
      const locked = layer?.pointerEvents === "none";
      const eye = createActionButton(
        visible ? "◉" : "○",
        "visibility",
        visible ? `Hide ${row.label}` : `Show ${row.label}`,
        visible,
        "stack-layer-eye",
      );
      eye.dataset.layerId = row.id;
      const lock = createActionButton(
        locked ? "🔒︎" : "·",
        "lock",
        locked ? `Unlock ${row.label}` : `Lock ${row.label}`,
        locked,
        "stack-layer-lock",
      );
      lock.dataset.layerId = row.id;
      rowEl.append(eye, lock);
    } else if (row.kind === "stack-item") {
      const item = row.stackId ? getStackItem(doc, row.stackId, row.id) : null;
      const visible = item ? item.visible !== false : row.visible;
      const locked = item?.pointerEvents === "none";
      const eye = createActionButton(
        visible ? "◉" : "○",
        "visibility",
        visible ? `Hide ${row.label}` : `Show ${row.label}`,
        visible,
        "stack-layer-eye",
      );
      eye.setAttribute("data-stack-item-action", "toggleVisible");
      if (row.stackId) eye.setAttribute("data-stack-id", row.stackId);
      eye.setAttribute("data-stack-item-id", row.id);
      const lock = createActionButton(
        locked ? "🔒︎" : "·",
        "lock",
        locked ? `Unlock ${row.label}` : `Lock ${row.label}`,
        locked,
        "stack-layer-lock",
      );
      lock.setAttribute("data-stack-item-action", "toggleLock");
      if (row.stackId) lock.setAttribute("data-stack-id", row.stackId);
      lock.setAttribute("data-stack-item-id", row.id);
      rowEl.append(eye, lock);
    }

    const nameSlot = createEl(ownerDoc, "span", "stack-layer-name-slot");
    if (row.kind === "layer") {
      const name = createEl(ownerDoc, "button", "stack-layer-name layer-select", row.label);
      name.type = "button";
      name.setAttribute("data-layer-action", "select");
      name.setAttribute("data-layer-id", row.id);
      name.setAttribute("aria-pressed", String(row.selected));
      name.title = row.label;
      nameSlot.appendChild(name);
    } else {
      const kindBadge = createEl(ownerDoc, "span", "stack-layer-kind-badge", row.kind);
      nameSlot.appendChild(kindBadge);
      const name = createEl(ownerDoc, "button", "stack-layer-name", row.label);
      name.type = "button";
      name.title = row.label;
      nameSlot.appendChild(name);
    }
    rowEl.appendChild(nameSlot);

    if (row.kind === "stack") {
      const badge = createEl(ownerDoc, "span", "stack-layer-badge", "stack");
      rowEl.appendChild(badge);
    } else if (row.kind === "pane") {
      const badge = createEl(ownerDoc, "span", "stack-layer-badge", "pane");
      rowEl.appendChild(badge);
    } else if (row.active && row.kind === "layer") {
      const badge = createEl(ownerDoc, "span", "stack-layer-badge", "active");
      rowEl.appendChild(badge);
    }
    if (row.hiddenPrefix) {
      const badge = createEl(ownerDoc, "span", "stack-layer-badge", "hidden");
      rowEl.appendChild(badge);
    }
    return rowEl;
  }

  function sync(): void {
    if (destroyed) return;
    const doc = docNow();
    pruneExpandedKeys(doc);
    autoExpandStackLayers(doc);
    selectedLayerId = resolveSelection(doc);
    if (renaming && !getLayer(doc, renaming.layerId)) renaming = null;
    if (renamingItem && !getStackItem(doc, renamingItem.stackId, renamingItem.itemId)) {
      renamingItem = null;
    }
    const page = dataSource.getRows({
      selectedId: selectedLayerId,
      expandedKeys,
      pageLimit,
      query,
      showHidden,
    });
    const scrollTop = list.scrollTop;
    const orderedEls: HTMLElement[] = [];
    rowEls.clear();
    list.replaceChildren();
    for (const row of page.rows) {
      const rowEl = createRow(row, doc);
      rowEls.set(row.key, rowEl);
      orderedEls.push(rowEl);
      if (renaming && row.key === `layer:${renaming.layerId}`) {
        rowEl.classList.add("is-renaming");
        const slot = rowEl.querySelector<HTMLElement>(".stack-layer-name-slot");
        if (slot) slot.replaceChildren(renaming.input);
      } else if (
        renamingItem &&
        row.key === `stack-item:${renamingItem.stackId}:${renamingItem.itemId}`
      ) {
        rowEl.classList.add("is-renaming");
        const slot = rowEl.querySelector<HTMLElement>(".stack-layer-name-slot");
        if (slot) slot.replaceChildren(renamingItem.input);
      }
    }
    for (const el of orderedEls) list.appendChild(el);
    if (page.hasMore) {
      const more = createEl(ownerDoc, "button", "stack-layer-more", "Load more");
      more.type = "button";
      more.setAttribute("data-layers-tree-more", "true");
      list.appendChild(more);
    }
    if (list.scrollTop !== scrollTop) list.scrollTop = scrollTop;
    duplicateButton.disabled = selectedLayerId === null;
    deleteButton.disabled = selectedLayerId === null;
  }

  function createNewLayer(): void {
    const vpWidth = container.clientWidth > 0 ? container.clientWidth : undefined;
    const vpHeight = container.clientHeight > 0 ? container.clientHeight : undefined;
    const plan = planNewStackLayer(docNow(), {
      ...(vpWidth !== undefined ? { viewportWidth: vpWidth } : {}),
      ...(vpHeight !== undefined ? { viewportHeight: vpHeight } : {}),
    });
    commitCommands([plan.command]);
    selectedLayerId = plan.layerId;
    userSelected = true;
    expandedKeys.add(`layer:${plan.layerId}`);
    expandedKeys.add(`node:${plan.rootId}`);
    options.onSelectLayer?.(plan.layerId);
    sync();
  }

  function duplicateSelectedLayer(): void {
    const doc = docNow();
    const layerId = selectedLayerId ?? resolveSelection(doc);
    if (!layerId) return;
    const plan = planDuplicateStackLayer(doc, layerId);
    if (!plan) return;
    commitCommands([plan.command]);
    selectedLayerId = plan.layerId;
    userSelected = true;
    expandedKeys.add(`layer:${plan.layerId}`);
    options.onSelectLayer?.(plan.layerId);
    sync();
  }

  function deleteSelectedLayer(): void {
    const doc = docNow();
    const layerId = selectedLayerId ?? resolveSelection(doc);
    if (!layerId) return;
    const command = planDeleteStackLayer(doc, layerId);
    if (!command) return;
    commitCommands([command]);
    selectedLayerId = null;
    userSelected = false;
    sync();
  }

  function toggleKey(key: string): void {
    if (expandedKeys.has(key)) {
      expandedKeys.delete(key);
      manuallyCollapsed.add(key);
    } else {
      expandedKeys.add(key);
      manuallyCollapsed.delete(key);
    }
    sync();
  }

  const onSearchInput = (): void => {
    query = searchInput.value;
    sync();
  };

  const onListClick = (event: Event): void => {
    const target = (event.target as EventTarget | null) ?? null;
    const more = closestElement(target, "[data-layers-tree-more]");
    if (more) {
      pageLimit += pageSize;
      sync();
      return;
    }
    if (closestElement(target, ".stack-layer-rename-input")) return;
    const toggle = closestElement(target, "[data-layer-tree-toggle]");
    if (toggle) {
      const key = toggle.getAttribute("data-layer-tree-toggle");
      if (key) toggleKey(key);
      return;
    }
    const itemActionEl = closestElement(target, "[data-stack-item-action]");
    if (itemActionEl) {
      const action = itemActionEl.getAttribute("data-stack-item-action");
      const rowEl = closestElement(itemActionEl, ".stack-layer-row");
      const stackId = itemActionEl.getAttribute("data-stack-id") ?? rowEl?.dataset.stackId;
      const itemId =
        itemActionEl.getAttribute("data-stack-item-id") ?? rowEl?.dataset.stackItemId;
      if (stackId && itemId) {
        if (action === "toggleVisible") toggleItemVisibility(stackId, itemId);
        else if (action === "toggleLock") toggleItemLock(stackId, itemId);
      }
      return;
    }
    const actionEl = closestElement(target, "[data-layer-action]");
    if (actionEl) {
      const action = actionEl.getAttribute("data-layer-action");
      const rowEl = closestElement(actionEl, ".stack-layer-row");
      const layerId = actionEl.getAttribute("data-layer-id") ?? rowEl?.dataset.layerId;
      if (layerId) {
        if (action === "select") selectLayer(layerId, true);
        else if (action === "visibility") toggleLayerVisibility(layerId);
        else if (action === "lock") toggleLayerLock(layerId);
      }
      return;
    }
    const rowEl = closestElement(target, ".stack-layer-row");
    if (!rowEl) return;
    if (closestElement(target, "button, input, select, textarea, a")) return;
    const kind = rowEl.dataset.layerKind;
    if (kind === "layer" && rowEl.dataset.layerId) {
      selectLayer(rowEl.dataset.layerId, true);
      return;
    }
    const ownerLayerId = rowEl.dataset.ownerLayerId;
    if (ownerLayerId) {
      selectedLayerId = ownerLayerId;
      userSelected = true;
      options.onSelectLayer?.(ownerLayerId);
      if (kind === "pane" && rowEl.dataset.paneId) {
        planAndCommit({ type: "focusNode", nodeId: rowEl.dataset.paneId });
      } else if (kind === "stack-item" && rowEl.dataset.nodeId) {
        planAndCommit({ type: "focusNode", nodeId: rowEl.dataset.nodeId });
      }
      sync();
    }
  };

  const onListDblClick = (event: Event): void => {
    const target = (event.target as EventTarget | null) ?? null;
    if (closestElement(target, ".stack-layer-rename-input")) return;
    const name = closestElement(target, ".stack-layer-name");
    if (!name) return;
    const rowEl = closestElement(name, ".stack-layer-row");
    if (!rowEl) return;
    prevent(event);
    const kind = rowEl.dataset.layerKind;
    if (kind === "layer" && rowEl.dataset.layerId) {
      startRename(rowEl.dataset.layerId);
    } else if (kind === "stack-item" && rowEl.dataset.stackId && rowEl.dataset.stackItemId) {
      startItemRename(rowEl.dataset.stackId, rowEl.dataset.stackItemId);
    }
  };

  const onFooterClick = (event: Event): void => {
    const target = (event.target as EventTarget | null) ?? null;
    const button = closestElement(target, "[data-layer-action]");
    if (!button) return;
    const action = button.getAttribute("data-layer-action");
    if (action === "new") createNewLayer();
    else if (action === "duplicate") duplicateSelectedLayer();
    else if (action === "delete") deleteSelectedLayer();
  };

  searchInput.addEventListener("input", onSearchInput);
  list.addEventListener("click", onListClick);
  list.addEventListener("dblclick", onListDblClick);
  footer.addEventListener("click", onFooterClick);

  sync();

  return {
    element: container,
    update() {
      if (destroyed) return;
      sync();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      searchInput.removeEventListener("input", onSearchInput);
      list.removeEventListener("click", onListClick);
      list.removeEventListener("dblclick", onListDblClick);
      footer.removeEventListener("click", onFooterClick);
      container.replaceChildren();
      container.classList.remove("stack-layer-manager");
      rowEls.clear();
      renaming = null;
      renamingItem = null;
      expandedKeys.clear();
      manuallyCollapsed.clear();
    },
  };
}
