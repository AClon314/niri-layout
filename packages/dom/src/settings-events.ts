import type { LayoutCommand, LayoutDoc, NodeId, PaneId } from "@niri-layout/core";
import {
  findNodePosition,
  focusTargetInSubtree,
  isAncestor,
  isDefaultLengthValue,
  isGapValue,
  isInputPriority,
  isMaxLengthValue,
  isRootPipe,
  layerOfNode,
  resolveInputPriority,
  resolvePipeTraits,
  resolvePipeUngroupable,
  validateCommand,
} from "@niri-layout/core";
import type { ActivateOptions } from "./activation.ts";
import type { FillMode } from "./layout-handle.ts";
import type { PipeSettingsState } from "./settings-state.ts";
import {
  descendantIdsOf,
  scrollSettingsTab,
  settingsFlowMode,
  syncSettingsActive,
  type SettingsTranslate,
} from "./settings-ui.ts";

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
}

export interface SettingsEvents {
  click(event: MouseEvent, pipeId: NodeId, panel: HTMLElement): void;
  change(event: Event, pipeId: NodeId, panel: HTMLElement): void;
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
        ? { type: "remove-pane", paneId: childId }
        : node.kind === "stack"
          ? { type: "remove-stack", stackId: childId }
          : { type: "remove-pipe", pipeId: childId };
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
        type: "set-pipe-traits",
        pipeId,
        patches: [{ trait: "label", value: value.length > 0 ? value : null }],
      });
      return;
    }
    if (field === "color") {
      const value = control.value.trim();
      emit({
        type: "set-pipe-traits",
        pipeId,
        patches: [{ trait: "color", value: value.length > 0 ? value : null }],
      });
      return;
    }
    if (field === "flow") {
      if (control.value === "") {
        if (!isRoot) {
          emit({
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "flow", inherit: true }],
          });
        }
        return;
      }
      if (control.value === "scroll" || control.value === "tabs") {
        emit({
          type: "set-pipe-traits",
          pipeId,
          patches: [{ trait: "flow", value: control.value }],
        });
      }
      return;
    }
    if (field === "resizeMode" && (control.value === "push" || control.value === "split")) {
      emit({ type: "set-resize-mode", mode: control.value });
      return;
    }
    if (
      field === "titleDoubleClick" &&
      (control.value === "niri" || control.value === "web" || control.value === "screen")
    ) {
      emit({ type: "set-title-double-click", mode: control.value });
      return;
    }
    if (
      field === "dragOutPopout" &&
      (control.value === "none" ||
        control.value === "auto" ||
        control.value === "pip" ||
        control.value === "window" ||
        control.value === "tab")
    ) {
      emit({ type: "set-drag-out-popout", popout: control.value });
      return;
    }
    if (
      field === "dragBackend" &&
      (control.value === "auto" || control.value === "pointer" || control.value === "native")
    ) {
      emit({ type: "set-drag-backend", mode: control.value });
      return;
    }
    if (field === "autoCloseEmpty") {
      if (!(control instanceof HTMLInputElement)) return;
      emit({
        type: "set-pipe-traits",
        pipeId,
        patches: [{ trait: "autoCloseEmpty", value: control.checked }],
      });
      return;
    }
    if (field === "singleTabsBar") {
      emit({ type: "set-single-tabs-bar", enabled: control.value === "true" });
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
      const order = parseOrder(control.value);
      if (!order) return;
      const current = resolveInputPriority(currentDoc);
      const next = {
        shortcuts: field === "inputPriorityShortcuts" ? order : current.shortcuts,
        gestures: field === "inputPriorityGestures" ? order : current.gestures,
      };
      if (isInputPriority(next)) emit({ type: "set-input-priority", inputPriority: next });
      return;
    }
    if (field === "doubleClickInterval" || field === "longPressDuration") {
      const value = Number(control.value);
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
      if (field === "doubleClickInterval") {
        emit({ type: "set-double-click-interval", interval: value });
      } else {
        emit({ type: "set-long-press-duration", duration: value });
      }
      return;
    }
    if (field === "newPaneType") {
      if (control.value.length === 0) {
        if (!isRoot) {
          emit({
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "newPaneType", inherit: true }],
          });
        }
        return;
      }
      emit({
        type: "set-pipe-traits",
        pipeId,
        patches: [{ trait: "newPaneType", value: control.value }],
      });
      return;
    }
    if (field === "stripPosition") {
      const value = control.value;
      if (value === "") {
        if (!isRoot) {
          emit({
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "stripPosition", inherit: true }],
          });
        }
        return;
      }
      if (value === "bottom" || value === "top" || value === "left" || value === "right") {
        emit({
          type: "set-pipe-traits",
          pipeId,
          patches: [{ trait: "stripPosition", value }],
        });
      }
      return;
    }
    if (field === "gap") {
      const raw = control.value.trim();
      if (raw.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({ type: "set-pipe-traits", pipeId, patches: [{ trait: "gap", value: null }] });
        } else {
          emit({
            type: "set-pipe-traits",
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
        emit({ type: "set-pipe-traits", pipeId, patches: [{ trait: "gap", value: gap }] });
        return;
      }
      if (!isGapValue(raw)) {
        control.setCustomValidity(deps.t("dom.settings.fields.gapInvalid"));
        control.reportValidity();
        return;
      }
      control.setCustomValidity("");
      emit({
        type: "set-pipe-traits",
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
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "maxLength", value: null }],
          });
        } else {
          emit({
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "maxLength", inherit: true }],
          });
        }
        return;
      }
      if (!isRoot && (value === "∞" || value === deps.t("dom.settings.fields.unlimited"))) {
        control.setCustomValidity("");
        emit({
          type: "set-pipe-traits",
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
        type: "set-pipe-traits",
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
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "defaultLength", value: null }],
          });
        } else {
          emit({
            type: "set-pipe-traits",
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
        type: "set-pipe-traits",
        pipeId,
        patches: [{ trait: "defaultLength", value }],
      });
      return;
    }
    if (field === "minLength") {
      const value = control.value.trim();
      if (value.length === 0) {
        control.setCustomValidity("");
        if (isRoot) {
          emit({
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "minLength", value: null }],
          });
        } else {
          emit({
            type: "set-pipe-traits",
            pipeId,
            patches: [{ trait: "minLength", inherit: true }],
          });
        }
        return;
      }
      if (!isRoot && (value === "∞" || value === deps.t("dom.settings.fields.unlimited"))) {
        control.setCustomValidity("");
        emit({
          type: "set-pipe-traits",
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
        type: "set-pipe-traits",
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
          ? { type: "remove-pane", paneId: id }
          : node.kind === "stack"
            ? { type: "remove-stack", stackId: id }
            : { type: "remove-pipe", pipeId: id };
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
      '[data-settings-action="close-selected"]',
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
      state.toggleTreeCollapsed(treeToggle.dataset.settingsTreeToggle);
      deps.render();
      return;
    }
    const resetTrait = target.closest<HTMLElement>("[data-settings-reset-trait]");
    if (resetTrait?.dataset.settingsResetTrait) {
      if (resetTrait.dataset.settingsResetTrait === "autoCloseEmpty") {
        event.preventDefault();
        deps.onCommand({
          type: "set-pipe-traits",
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
    if (action === "add-pane") {
      deps.actions.addPane(pipeId);
      return;
    }
    if (action === "dissolve") {
      if (isRootPipe(currentDoc, pipeId) || !resolvePipeUngroupable(pipe)) return;
      state.activePipeId = null;
      state.selection.clear();
      deps.onCommand({ type: "dissolve-pipe", pipeId });
      deps.render();
      return;
    }
    if (action === "fill-niri") {
      deps.actions.toggleFill(pipeId, "niri");
      return;
    }
    if (action === "fill-web") {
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
    if (action === "center" || action === "center-follow") {
      deps.actions.center(pipeId, action === "center-follow");
      return;
    }
    if (action === "strip-cycle") {
      const order = ["bottom", "top", "left", "right"] as const;
      const current = resolvePipeTraits(currentDoc, pipeId).stripPosition;
      const next = order[(order.indexOf(current) + 1) % order.length]!;
      deps.onCommand({
        type: "set-pipe-traits",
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
    if (action === "close-selected") {
      targets = descendantIdsOf(currentDoc, pipeId, state.showHidden).filter((id) =>
        state.selection.has(id),
      );
    } else if (action === "close-others") {
      targets = activeChild ? pipe.children.filter((id) => id !== activeChild) : [];
    } else if (action === "close-all") {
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
              ? { type: "remove-pane", paneId: childId }
              : node.kind === "stack"
                ? { type: "remove-stack", stackId: childId }
                : { type: "remove-pipe", pipeId: childId };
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

  return { click: onSettingsClick, change: onSettingsChange };
}
