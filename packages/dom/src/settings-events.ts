import type { LayoutCommand, LayoutDoc, NodeId, PaneId } from "@niri-layout/core";
import {
  defaultPipeTraits,
  findNodePosition,
  focusTargetInSubtree,
  isAncestor,
  isDefaultLengthValue,
  isGapValue,
  isInputPriority,
  isMaxLengthValue,
  isRootPipe,
  isStackItemVisible,
  layerOfNode,
  resolveInputPriority,
  resolvePaneCloseable,
  resolvePipeTraits,
  resolvePipeUngroupable,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  validateCommand,
} from "@niri-layout/core";
import type { ActivateOptions } from "./activation.ts";
import type { FillMode } from "./layout-handle.ts";
import {
  planAddScopedStack,
  planAddStackItem,
  planAttachOverlayStack,
  planMoveStackItem,
  stackItemOf,
} from "./settings-layers.ts";
import type { PipeSettingsState } from "./settings-state.ts";
import {
  SETTINGS_PIPE_ID,
  descendantIdsOf,
  scrollSettingsTab,
  settingsFlowMode,
  syncSettingsActive,
  type SettingsTranslate,
} from "./settings-ui.ts";
import { DEFAULT_TREE_PAGE_SIZE } from "./tree-view.ts";

export interface SettingsPanelActionHooks {
  resetAll(): void;
  rename(pipeId: NodeId): void;
  addPane(pipeId: NodeId): void;
  toggleFill(pipeId: NodeId, mode: FillMode): void;
  screenFill(pipeId: NodeId): void;
  toggleExpand(pipeId: NodeId): void;
  center(pipeId: NodeId, follow: boolean): void;
}

export interface SettingsEventDeps {
  state: PipeSettingsState;
  getDoc(): LayoutDoc;
  t: SettingsTranslate;
  onCommand(command: LayoutCommand): void;
  render(): void;
  setOpen(pipeId: NodeId | null): void;
  activate(targetId: NodeId, options: ActivateOptions): PaneId | null;
  actions: SettingsPanelActionHooks;
  searchTree(kind: "tabs" | "layers", pipeId: NodeId, query: string): void;
  /** Notify the host-mounted settings LayoutDoc when a tab chip is activated. */
  onEmbedTabSelect?(pipeId: NodeId, tabId: string): void;
}

export interface SettingsEvents {
  click(event: MouseEvent, pipeId: NodeId, panel: HTMLElement): void;
  change(event: Event, pipeId: NodeId, panel: HTMLElement): void;
  input(event: Event, pipeId: NodeId, panel: HTMLElement): void;
}

export function createSettingsEvents(deps: SettingsEventDeps): SettingsEvents {
  const { state } = deps;

  function removeSettingsChild(childId: NodeId): void {
    const docNow = deps.getDoc();
    const node = docNow.nodes[childId];
    if (!node) return;
    if (node.kind === "pipe" && isRootPipe(docNow, childId)) return;
    if (!findNodePosition(docNow, childId)) return;
    const command: LayoutCommand =
      node.kind === "pane"
        ? { type: "removePane", paneId: childId }
        : node.kind === "stack"
          ? { type: "removeStack", stackId: childId }
          : { type: "removePipe", pipeId: childId };
    if (validateCommand(docNow, command) !== null) return;
    deps.onCommand(command);
  }

  function afterSettingsMutation(): void {
    if (state.activePipeId !== null && !deps.getDoc().nodes[state.activePipeId]) {
      state.activePipeId = null;
      state.selection.clear();
    }
    deps.render();
  }

  function focusSettingsChild(pipeId: NodeId, childId: NodeId): void {
    const docNow = deps.getDoc();
    const layer = layerOfNode(docNow, pipeId);
    if (!layer) return;
    const paneId = focusTargetInSubtree(docNow, layer, childId);
    if (!paneId) return;
    deps.activate(childId, { by: "settings", camera: "nearest", closeSettings: true });
  }

  function onSettingsFieldChange(
    field: string,
    control: HTMLInputElement | HTMLSelectElement,
    pipeId: NodeId,
  ): void {
    const currentDoc = deps.getDoc();
    const pipe = currentDoc.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return;
    const isRoot = isRootPipe(currentDoc, pipeId);
    const emit = (command: LayoutCommand): void => {
      deps.onCommand(command);
      deps.render();
    };
    if (field === "label") {
      const value = control.value.trim();
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "label", value: value.length > 0 ? value : null }],
      });
      return;
    }
    if (field === "color") {
      const value = control.value.trim();
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "color", value: value.length > 0 ? value : null }],
      });
      return;
    }
    if (field === "flowAxis") {
      if (control.value === "x" || control.value === "y") {
        emit({
          type: "setPipeFlowAxis",
          pipeId,
          flowAxis: control.value,
        });
      }
      return;
    }
    if (field === "flow") {
      if (control.value === "") {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "flow", inherit: true }],
          });
        }
        return;
      }
      if (control.value === "scroll" || control.value === "tabs") {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && control.value === defaultPipeTraits().flow
              ? { trait: "flow", inherit: true }
              : { trait: "flow", value: control.value },
          ],
        });
      }
      return;
    }
    if (field === "resizeMode") {
      if (control.value === "") {
        if (!isRoot) {
          emit({ type: "setPipeTraits", pipeId, patches: [{ trait: "resizeMode", inherit: true }] });
        }
        return;
      }
      if (control.value === "push" || control.value === "split") {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && control.value === defaultPipeTraits().resizeMode
              ? { trait: "resizeMode", inherit: true }
              : { trait: "resizeMode", value: control.value },
          ],
        });
      }
      return;
    }
    if (field === "titleDoubleClick") {
      if (control.value === "") {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "titleDoubleClick", inherit: true }],
          });
        }
        return;
      }
      if (
        control.value === "niri" ||
        control.value === "web" ||
        control.value === "screen"
      ) {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && control.value === defaultPipeTraits().titleDoubleClick
              ? { trait: "titleDoubleClick", inherit: true }
              : { trait: "titleDoubleClick", value: control.value },
          ],
        });
      }
      return;
    }
    if (field === "dragOutPopout") {
      if (control.value === "") {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "dragOutPopout", inherit: true }],
          });
        }
        return;
      }
      if (
        control.value === "none" ||
        control.value === "auto" ||
        control.value === "pip" ||
        control.value === "window" ||
        control.value === "tab"
      ) {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && control.value === defaultPipeTraits().dragOutPopout
              ? { trait: "dragOutPopout", inherit: true }
              : { trait: "dragOutPopout", value: control.value },
          ],
        });
      }
      return;
    }
    if (field === "dragBackend") {
      if (control.value === "") {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "dragBackend", inherit: true }],
          });
        }
        return;
      }
      if (
        control.value === "auto" ||
        control.value === "pointer" ||
        control.value === "native"
      ) {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && control.value === defaultPipeTraits().dragBackend
              ? { trait: "dragBackend", inherit: true }
              : { trait: "dragBackend", value: control.value },
          ],
        });
      }
      return;
    }
    if (field === "autoCloseEmpty") {
      if (!(control instanceof HTMLInputElement)) return;
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "autoCloseEmpty", value: control.checked }],
      });
      return;
    }
    if (field === "singleTabsBar") {
      if (control.value === "") {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "singleTabsBar", inherit: true }],
          });
        }
        return;
      }
      if (control.value === "true" || control.value === "false") {
        const enabled = control.value === "true";
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && enabled === defaultPipeTraits().singleTabsBar
              ? { trait: "singleTabsBar", inherit: true }
              : { trait: "singleTabsBar", value: enabled },
          ],
        });
      }
      return;
    }
    if (field === "inputPriorityShortcuts" || field === "inputPriorityGestures") {
      const parseOrder = (raw: string): ("layout" | "host" | "pane")[] | null => {
        const parts = raw.split(">");
        const order = parts.filter(
          (part): part is "layout" | "host" | "pane" =>
            part === "layout" || part === "host" || part === "pane",
        );
        return order.length === 3 && new Set(order).size === 3 ? order : null;
      };
      const panel = control.closest("form");
      const shortcutsControl = panel?.querySelector<HTMLSelectElement>(
        'select[data-settings-field="inputPriorityShortcuts"]',
      );
      const gesturesControl = panel?.querySelector<HTMLSelectElement>(
        'select[data-settings-field="inputPriorityGestures"]',
      );
      const shortcutsRaw = shortcutsControl ? shortcutsControl.value : control.value;
      const gesturesRaw = gesturesControl ? gesturesControl.value : control.value;
      if (!isRoot && shortcutsRaw === "" && gesturesRaw === "") {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "inputPriority", inherit: true }],
        });
        return;
      }
      const current = resolveInputPriority(currentDoc, pipeId);
      const shortcuts = shortcutsRaw === "" ? current.shortcuts : parseOrder(shortcutsRaw);
      const gestures = gesturesRaw === "" ? current.gestures : parseOrder(gesturesRaw);
      if (!shortcuts || !gestures) return;
      const next = { shortcuts, gestures };
      if (isInputPriority(next)) {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "inputPriority", value: next }],
        });
      }
      return;
    }
    if (field === "doubleClickInterval" || field === "longPressDuration") {
      const raw = control.value.trim();
      if (raw.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: field, value: null }],
          });
        } else {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: field, inherit: true }],
          });
        }
        return;
      }
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 10 || value > 10000) {
        control.setCustomValidity(
          deps.t(
            field === "doubleClickInterval"
              ? "dom.settings.fields.doubleClickIntervalInvalid"
              : "dom.settings.fields.longPressDurationInvalid",
          ),
        );
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      state.detectorState.delete(`${pipeId}:${field}`);
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: field, value }],
      });
      return;
    }
    if (field === "newPaneType") {
      if (control.value.length === 0) {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "newPaneType", inherit: true }],
          });
        }
        return;
      }
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [
          isRoot && control.value === defaultPipeTraits().newPaneType
            ? { trait: "newPaneType", inherit: true }
            : { trait: "newPaneType", value: control.value },
        ],
      });
      return;
    }
    if (field === "stripPosition") {
      const value = control.value;
      if (value === "") {
        if (!isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "stripPosition", inherit: true }],
          });
        }
        return;
      }
      if (value === "bottom" || value === "top" || value === "left" || value === "right") {
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [
            isRoot && value === defaultPipeTraits().stripPosition
              ? { trait: "stripPosition", inherit: true }
              : { trait: "stripPosition", value },
          ],
        });
      }
      return;
    }
    if (field === "gap") {
      const raw = control.value.trim();
      if (raw.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({ type: "setPipeTraits", pipeId, patches: [{ trait: "gap", value: null }] });
        } else {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "gap", inherit: true }],
          });
        }
        return;
      }
      if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
        const gap = Number(raw);
        if (!Number.isFinite(gap) || gap < 0) {
          control.setCustomValidity(deps.t("dom.settings.fields.gapInvalid"));
          control.reportValidity();
          return;
        }
        control.setCustomValidity("");
        emit({ type: "setPipeTraits", pipeId, patches: [{ trait: "gap", value: gap }] });
        return;
      }
      if (!isGapValue(raw)) {
        control.setCustomValidity(deps.t("dom.settings.fields.gapInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "gap", value: raw }],
      });
      return;
    }
    if (field === "maxLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "maxLength", value: null }],
          });
        } else {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "maxLength", inherit: true }],
          });
        }
        return;
      }
      if (!isRoot && (value === "∞" || value === deps.t("dom.settings.fields.unlimited"))) {
        control.setCustomValidity("");
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "maxLength", value: null }],
        });
        return;
      }
      if (!isMaxLengthValue(value)) {
        control.setCustomValidity(deps.t("dom.settings.fields.maxLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "maxLength", value }],
      });
      return;
    }
    if (field === "defaultLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "defaultLength", value: null }],
          });
        } else {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "defaultLength", inherit: true }],
          });
        }
        return;
      }
      if (!isDefaultLengthValue(value)) {
        control.setCustomValidity(deps.t("dom.settings.fields.defaultLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "defaultLength", value }],
      });
      return;
    }
    if (field === "fillMinLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "fillMinLength", inherit: true }],
        });
        return;
      }
      if (
        value === "∞" ||
        value.toLowerCase() === "none" ||
        value === deps.t("dom.settings.fields.fillMinLengthNone")
      ) {
        control.setCustomValidity("");
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "fillMinLength", value: null }],
        });
        return;
      }
      if (!isMaxLengthValue(value)) {
        control.setCustomValidity(deps.t("dom.settings.fields.fillMinLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "fillMinLength", value }],
      });
      return;
    }
    if (field === "minLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "minLength", value: null }],
          });
        } else {
          emit({
            type: "setPipeTraits",
            pipeId,
            patches: [{ trait: "minLength", inherit: true }],
          });
        }
        return;
      }
      if (!isRoot && (value === "∞" || value === deps.t("dom.settings.fields.unlimited"))) {
        control.setCustomValidity("");
        emit({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "minLength", value: null }],
        });
        return;
      }
      if (!isMaxLengthValue(value)) {
        control.setCustomValidity(deps.t("dom.settings.fields.minLengthInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "minLength", value }],
      });
    }
  }

  function syncSettingsSelectionUi(panel: HTMLElement, pipeId: NodeId): void {
    const doc = deps.getDoc();
    const all = descendantIdsOf(doc, pipeId, state.showHidden).filter((id) => {
      const node = doc.nodes[id];
      if (!node) return false;
      const cmd: LayoutCommand =
        node.kind === "pane"
          ? { type: "removePane", paneId: id }
          : node.kind === "stack"
            ? { type: "removeStack", stackId: id }
            : { type: "removePipe", pipeId: id };
      return validateCommand(doc, cmd) === null;
    });
    const allSet = new Set(all);
    state.pruneSelection(allSet);
    for (const check of panel.querySelectorAll<HTMLInputElement>("[data-settings-check]")) {
      const childId = check.dataset.settingsCheck;
      if (childId) check.checked = state.selection.has(childId);
    }
    const selected = all.filter((id) => state.selection.has(id)).length;
    const selectAll = panel.querySelector<HTMLInputElement>("[data-settings-select-all]");
    if (selectAll) {
      selectAll.checked = all.length > 0 && selected === all.length;
      selectAll.indeterminate = selected > 0 && selected < all.length;
    }
    const closeSelected = panel.querySelector<HTMLButtonElement>(
      '[data-settings-action="closeSelected"]',
    );
    if (closeSelected) closeSelected.disabled = selected === 0;
  }

  function onSettingsClick(event: MouseEvent, pipeId: NodeId, panel: HTMLElement): void {
    if (state.consumeSuppressedClick()) return;
    const target = event.target as Element | null;
    if (!(target instanceof Element)) return;
    const treeToggle = target.closest<HTMLElement>("[data-settings-tree-toggle]");
    if (treeToggle?.dataset.settingsTreeToggle) {
      event.preventDefault();
      if (
        treeToggle.dataset.settingsTreeKey === "synthetic:settings" ||
        treeToggle.dataset.settingsTreeToggle === SETTINGS_PIPE_ID
      ) {
        state.toggleTreeCollapsed(SETTINGS_PIPE_ID);
      } else {
        const key =
          treeToggle.dataset.settingsTreeKey ?? treeToggle.dataset.settingsTreeToggle;
        state.toggleTreeExpanded(state.tabsTreeFor(pipeId), key);
      }
      deps.render();
      return;
    }
    const treeMore = target.closest<HTMLElement>("[data-settings-tree-more]");
    if (treeMore) {
      event.preventDefault();
      state.tabsTreeFor(pipeId).pageLimit += DEFAULT_TREE_PAGE_SIZE;
      deps.render();
      return;
    }
    const layersToggle = target.closest<HTMLElement>("[data-settings-layers-toggle]");
    if (layersToggle?.dataset.settingsLayersToggle) {
      event.preventDefault();
      const key =
        layersToggle.dataset.settingsLayersKey ?? layersToggle.dataset.settingsLayersToggle;
      state.toggleTreeExpanded(state.layersTreeFor(pipeId), key);
      deps.render();
      return;
    }
    const layersMore = target.closest<HTMLElement>("[data-settings-layers-more]");
    if (layersMore) {
      event.preventDefault();
      state.layersTreeFor(pipeId).pageLimit += DEFAULT_TREE_PAGE_SIZE;
      deps.render();
      return;
    }
    const layersAddStack = target.closest<HTMLElement>("[data-settings-layers-add-stack]");
    if (layersAddStack) {
      event.preventDefault();
      const plan = planAddScopedStack(deps.getDoc(), pipeId, deps.t);
      if (!plan) return;
      const tree = state.layersTreeFor(pipeId);
      tree.expandedIds.add(`node:${pipeId}`);
      tree.expandedIds.add(`node:${plan.stackId}`);
      deps.onCommand(plan.command);
      deps.render();
      return;
    }
    const layersAction = target.closest<HTMLElement>("[data-settings-layers-action]");
    if (layersAction?.dataset.settingsLayersAction) {
      event.preventDefault();
      const action = layersAction.dataset.settingsLayersAction;
      const docNow = deps.getDoc();
      const targetId = layersAction.dataset.settingsLayersTarget;
      if (action === "addItem" && targetId) {
        const plan = planAddStackItem(docNow, targetId, deps.t);
        if (!plan) return;
        state.layersTreeFor(pipeId).expandedIds.add(`node:${targetId}`);
        deps.onCommand(plan.command);
        deps.render();
        return;
      }
      if (action === "removeStack" && targetId) {
        const command: LayoutCommand = { type: "removeStack", stackId: targetId };
        if (validateCommand(docNow, command) !== null) return;
        deps.onCommand(command);
        deps.render();
        return;
      }
      if (action === "attachStack" && targetId) {
        const plan = planAttachOverlayStack(docNow, targetId, deps.t);
        if (!plan) return;
        const tree = state.layersTreeFor(pipeId);
        tree.expandedIds.add(`node:${targetId}`);
        tree.expandedIds.add(`node:${plan.stackId}`);
        deps.onCommand(plan.command);
        deps.render();
        return;
      }
      if (action === "expandOverlay" && targetId) {
        const tree = state.layersTreeFor(pipeId);
        tree.expandedIds.add(`node:${targetId}`);
        const paneId = layersAction.dataset.settingsLayersPane;
        if (paneId) tree.expandedIds.add(`node:${paneId}`);
        deps.render();
        return;
      }
      const stackId = layersAction.dataset.settingsLayersStack;
      const itemId = layersAction.dataset.settingsLayersItem;
      if (!stackId || !itemId) return;
      const entry = stackItemOf(docNow, stackId, itemId);
      if (!entry) return;
      if (action === "removeItem") {
        const node = docNow.nodes[entry.item.nodeId];
        if (node?.kind === "pane" && !resolvePaneCloseable(node)) return;
        const command: LayoutCommand = {
          type: "removeStackItem",
          stackId,
          itemId,
        };
        if (validateCommand(docNow, command) !== null) return;
        deps.onCommand(command);
        deps.render();
        return;
      }
      if (action === "moveUp" || action === "moveDown") {
        const command = planMoveStackItem(
          docNow,
          stackId,
          itemId,
          action === "moveUp" ? 1 : -1,
        );
        if (!command) return;
        deps.onCommand(command);
        deps.render();
        return;
      }
      let command: LayoutCommand | null = null;
      if (action === "toggleVisible") {
        command = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { visible: !isStackItemVisible(entry.item) },
        };
      } else if (action === "toggleLock") {
        const locked = resolveStackItemPointerEvents(entry.item) === "none";
        command = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { pointerEvents: locked ? "auto" : "none" },
        };
      } else if (action === "toggleFollow") {
        command = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { follow: !resolveStackItemFollow(entry.item) },
        };
      } else if (action === "opacityDown" || action === "opacityUp") {
        const current = resolveStackItemOpacity(entry.item);
        const next = Math.max(
          0,
          Math.min(1, Math.round((current + (action === "opacityUp" ? 0.1 : -0.1)) * 10) / 10),
        );
        command = {
          type: "setStackItem",
          stackId,
          itemId,
          patch: { opacity: next >= 1 ? null : next },
        };
      }
      if (!command || validateCommand(docNow, command) !== null) return;
      deps.onCommand(command);
      deps.render();
      return;
    }
    const fillMinLengthNone = target.closest<HTMLElement>(
      '[data-settings-action="fillMinLengthNone"]',
    );
    if (fillMinLengthNone) {
      event.preventDefault();
      deps.onCommand({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "fillMinLength", value: null }],
      });
      deps.render();
      return;
    }
    const equalize = target.closest<HTMLElement>('[data-settings-action="equalizePipe"]');
    if (equalize) {
      event.preventDefault();
      if ((equalize as HTMLButtonElement).disabled) return;
      const command: LayoutCommand = { type: "equalizePipe", pipeId };
      if (validateCommand(deps.getDoc(), command) !== null) return;
      deps.onCommand(command);
      deps.render();
      return;
    }
    const resetTrait = target.closest<HTMLElement>("[data-settings-reset-trait]");
    if (resetTrait?.dataset.settingsResetTrait) {
      const trait = resetTrait.dataset.settingsResetTrait;
      if (trait === "autoCloseEmpty") {
        event.preventDefault();
        deps.onCommand({
          type: "setPipeTraits",
          pipeId,
          patches: [{ trait: "autoCloseEmpty", inherit: true }],
        });
        deps.render();
      }
      return;
    }
    const openPipeButton = target.closest<HTMLElement>("[data-settings-open-pipe]");
    if (openPipeButton?.dataset.settingsOpenPipe) {
      const targetPipeId = openPipeButton.dataset.settingsOpenPipe;
      const targetPipe = deps.getDoc().nodes[targetPipeId];
      if (!targetPipe || targetPipe.kind !== "pipe") return;
      state.activeTab.set(targetPipeId, "tabs");
      deps.setOpen(targetPipeId);
      return;
    }
    const resetAll = target.closest<HTMLElement>("[data-settings-reset-all]");
    if (resetAll) {
      event.preventDefault();
      deps.actions.resetAll();
      return;
    }
    const rootLink = target.closest<HTMLElement>("[data-settings-root-link]");
    if (rootLink?.dataset.settingsRootLink) {
      event.preventDefault();
      const rootId = rootLink.dataset.settingsRootLink;
      const rootNode = deps.getDoc().nodes[rootId];
      if (!rootNode || rootNode.kind !== "pipe") return;
      state.activeTab.set(rootId, "tabs");
      deps.setOpen(rootId);
      return;
    }
    const embedTab = target.closest<HTMLElement>("[data-settings-embed-tab]");
    if (embedTab?.dataset.settingsEmbedTab) {
      const nextTab = embedTab.dataset.settingsEmbedTab;
      state.activeTab.set(pipeId, nextTab);
      deps.onEmbedTabSelect?.(pipeId, nextTab);
      syncSettingsActive(panel, nextTab);
      if (settingsFlowMode(panel) === "tabs") {
        const body = panel.querySelector<HTMLElement>(
          ".nl-pipe-settings-pipe > .nl-pipe-body",
        );
        if (body) body.scrollTop = 0;
      } else {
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
      state.selection.delete(childId);
      removeSettingsChild(childId);
      afterSettingsMutation();
      return;
    }
    const actionButton = target.closest<HTMLElement>("[data-settings-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.settingsAction;
    const currentDoc = deps.getDoc();
    const pipe = currentDoc.nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return;
    if (action === "rename") {
      deps.actions.rename(pipeId);
      return;
    }
    if (action === "addPane") {
      deps.actions.addPane(pipeId);
      return;
    }
    if (action === "dissolve") {
      if (isRootPipe(currentDoc, pipeId) || !resolvePipeUngroupable(pipe)) return;
      state.activePipeId = null;
      state.selection.clear();
      deps.onCommand({ type: "dissolvePipe", pipeId });
      deps.render();
      return;
    }
    if (action === "fillNiri") {
      deps.actions.toggleFill(pipeId, "niri");
      return;
    }
    if (action === "fillWeb") {
      deps.actions.toggleFill(pipeId, "web");
      return;
    }
    if (action === "screen") {
      deps.actions.screenFill(pipeId);
      return;
    }
    if (action === "expand") {
      deps.actions.toggleExpand(pipeId);
      return;
    }
    if (action === "center" || action === "centerFollow") {
      deps.actions.center(pipeId, action === "centerFollow");
      return;
    }
    if (action === "stripCycle") {
      const order = ["bottom", "top", "left", "right"] as const;
      const current = resolvePipeTraits(currentDoc, pipeId).stripPosition;
      const next = order[(order.indexOf(current) + 1) % order.length]!;
      deps.onCommand({
        type: "setPipeTraits",
        pipeId,
        patches: [{ trait: "stripPosition", value: next }],
      });
      deps.render();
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
    if (action === "closeSelected") {
      targets = descendantIdsOf(currentDoc, pipeId, state.showHidden).filter((id) =>
        state.selection.has(id),
      );
    } else if (action === "closeOthers") {
      targets = activeChild ? pipe.children.filter((id) => id !== activeChild) : [];
    } else if (action === "closeAll") {
      targets = [...pipe.children];
    }
    if (targets.length === 0) return;
    state.selection.clear();
    for (const childId of targets) removeSettingsChild(childId);
    afterSettingsMutation();
  }

  function onSettingsChange(event: Event, pipeId: NodeId, panel: HTMLElement): void {
    const target = event.target;
    const pipe = deps.getDoc().nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return;
    if (
      (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) &&
      target.dataset.settingsField
    ) {
      onSettingsFieldChange(target.dataset.settingsField, target, pipeId);
      return;
    }
    if (!(target instanceof HTMLInputElement)) return;
    if (target.dataset.settingsShowHidden !== undefined) {
      state.showHidden = target.checked;
      const tree = state.tabsTreeFor(pipeId);
      if (tree.query.trim().length > 0) {
        deps.searchTree("tabs", pipeId, tree.query);
      }
      deps.render();
      return;
    }
    if (target.dataset.settingsLayersShowHidden !== undefined) {
      state.setLayersShowHidden(pipeId, target.checked);
      const tree = state.layersTreeFor(pipeId);
      if (tree.query.trim().length > 0) {
        deps.searchTree("layers", pipeId, tree.query);
      }
      deps.render();
      return;
    }
    if (target.dataset.settingsSelectAll !== undefined) {
      state.selection.clear();
      if (target.checked) {
        const docNow = deps.getDoc();
        for (const childId of descendantIdsOf(docNow, pipeId, state.showHidden)) {
          const node = docNow.nodes[childId];
          if (!node) continue;
          const cmd: LayoutCommand =
            node.kind === "pane"
              ? { type: "removePane", paneId: childId }
              : node.kind === "stack"
                ? { type: "removeStack", stackId: childId }
                : { type: "removePipe", pipeId: childId };
          if (validateCommand(docNow, cmd) === null) state.selection.add(childId);
        }
      }
      syncSettingsSelectionUi(panel, pipeId);
      return;
    }
    const childId = target.dataset.settingsCheck;
    if (!childId) return;
    if (target.checked) state.selection.add(childId);
    else state.selection.delete(childId);
    syncSettingsSelectionUi(panel, pipeId);
  }

  function onSettingsInput(event: Event, pipeId: NodeId): void {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.dataset.settingsTreeSearch !== undefined) {
      const query = target.value;
      state.tabsTreeFor(pipeId).query = query;
      deps.searchTree("tabs", pipeId, query);
      deps.render();
      return;
    }
    if (target.dataset.settingsLayersSearch !== undefined) {
      const query = target.value;
      state.layersTreeFor(pipeId).query = query;
      deps.searchTree("layers", pipeId, query);
      deps.render();
    }
  }

  return {
    click: onSettingsClick,
    change: onSettingsChange,
    input: (event, pipeId, _panel) => onSettingsInput(event, pipeId),
  };
}
