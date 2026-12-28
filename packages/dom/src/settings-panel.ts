import type {
  LayoutCommand,
  LayoutDoc,
  LayoutGeometry,
  NodeId,
  PaneId,
  Pipe,
} from "@niri-layout/core";
import {
  activeLayer,
  applyCommand,
  buildSettingsLayoutDoc,
  validateCommand,
  defaultPipeTraits,
  isAncestor,
  isLayerLive,
  isRootPipe,
  layerOfNode,
  resolveDoubleClickInterval,
  resolveDragBackend,
  resolveDragOutPopout,
  resolveLongPressDuration,
  resolveParentPipeTraits,
  resolvePipeTraits,
  resolvePipeUngroupable,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveTitleDoubleClick,
} from "@niri-layout/core";
import type { ActivateOptions } from "./activation.ts";
import { el, px } from "./dom.ts";
import type { LayoutHandle } from "./layout-handle.ts";
import type { LayoutI18n } from "./i18n.ts";
import type { CameraCenterMode, MountOptions, PipeSettingsHostContext, PipeSettingsTab } from "./mount-options.ts";
import type { PaneTypeOption } from "./pane-types.ts";
import { createSettingsEvents, type SettingsPanelActionHooks } from "./settings-events.ts";
import {
  renderPipeFieldsPane,
  type SettingsFieldsContext,
} from "./settings-fields.ts";
import { bindSettingsInteractions } from "./settings-interactions.ts";
import {
  collectSettingsLayersModel,
  renderSettingsLayersPane,
  settingsLayersDetailTokens,
} from "./settings-layers.ts";
import { PipeSettingsState } from "./settings-state.ts";
import {
  SETTINGS_PIPE_ID,
  captureSettingsFlowAnchor,
  captureSettingsFocus,
  collectSettingsTabTreeModel,
  readSettingsScroll,
  renderSettingsTabsSection,
  restoreSettingsFocusSnapshot,
  restoreSettingsScroll,
  sameSettingsRenderKey,
  scrollSettingsTab,
  settingsTreeRowFromLayout,
  settingsWidthLimits,
  syncSettingsWidth,
  type SettingsFlow,
  type SettingsPaneEntry,
  type SettingsRenderKey,
  type SettingsTabSnapshot,
  type SettingsTranslate,
} from "./settings-ui.ts";
import {
  createAsyncTreeSearcher,
  type AsyncTreeSearcher,
} from "./tree-view.ts";

type SettingsTreeKind = "tabs" | "layers";

export interface SettingsPanelRecord {
  id: NodeId;
  el: HTMLElement;
  strip: HTMLElement | null;
  settings: HTMLElement | null;
  settingsKey: SettingsRenderKey | null;
  settingsCleanups: Array<() => void>;
}

export interface SettingsPanelOptions {
  root: HTMLElement;
  t: SettingsTranslate;
  i18nRevision(): number;
  getDoc(): LayoutDoc;
  getGeometry(): LayoutGeometry;
  domId(kind: string, key: string): string;
  i18n: LayoutI18n;
  mountLayout(container: HTMLElement, options: MountOptions): LayoutHandle;
  view: {
    fillState(pipeId: NodeId): string;
    isExpanded(pipeId: NodeId): boolean;
    cameraCenter(): CameraCenterMode;
  };
  host: {
    paneTypes(): ReadonlyArray<PaneTypeOption>;
    tabs(pipe: Pipe, context: PipeSettingsHostContext): readonly PipeSettingsTab[];
    renderActions(
      pipe: Pipe,
      slot: HTMLElement,
      context: PipeSettingsHostContext,
    ): void | (() => void);
    renderPreferences(
      pipe: Pipe,
      slot: HTMLElement,
      context: PipeSettingsHostContext,
    ): void | (() => void);
  };
  callbacks: {
    onCommand(command: LayoutCommand): void;
    render(): void;
    activate(targetId: NodeId, options: ActivateOptions): PaneId | null;
    paneElement(paneId: PaneId): HTMLElement | null;
    canResetAll: boolean;
    actions: SettingsPanelActionHooks;
  };
}

export interface PipeSettingsPanel {
  readonly openPipeId: NodeId | null;
  isOpen(pipeId: NodeId): boolean;
  toggle(pipeId: NodeId): void;
  setOpen(pipeId: NodeId | null): void;
  openAtTab(pipeId: NodeId | null, tabId?: string): void;
  closeForViewAction(): void;
  renderPanel(record: SettingsPanelRecord): void;
  destroy(): void;
}

/**
 * Owns the protected pipe-settings panel lifecycle for one mount: open/close
 * focus restoration, render-key rebuilds, protected DOM sections, field/tab
 * event dispatch and runtime state. Layout state stays in `LayoutDoc`; all
 * panel/selection/scroll-memory state is runtime-only and disposed with mount.
 */
export function createPipeSettingsPanel(options: SettingsPanelOptions): PipeSettingsPanel {
  const { root, t } = options;
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const state = new PipeSettingsState();
  const panels = new Map<NodeId, HTMLElement>();
  interface MountedSettings {
    pipeId: NodeId;
    panel: HTMLElement;
    mountContainer: HTMLElement;
    innerWrap: HTMLElement;
    embed: HTMLElement;
    handle: LayoutHandle;
    doc: LayoutDoc;
    cancelRestore?: () => void;
  }
  let mounted: MountedSettings | null = null;
  function selectMountedTab(pipeId: NodeId, tabId: string): void {
    if (!mounted || mounted.pipeId !== pipeId) return;
    mounted.cancelRestore?.();
    const paneId = `_settings:${tabId}`;
    if (!mounted.doc.nodes[paneId]) return;
    const command: LayoutCommand = { type: "focusPane", paneId };
    if (validateCommand(mounted.doc, command) !== null) return;
    const nextDoc = applyCommand(mounted.doc, command);
    if (nextDoc === mounted.doc) return;
    mounted.doc = nextDoc;
    mounted.handle.layout.update(nextDoc);
  }
  const settingsDomId = (pipeId: NodeId): string => options.domId("settings", pipeId);
  const widthLimits = (recordId: NodeId) =>
    settingsWidthLimits(options.getDoc(), options.getGeometry(), root, recordId);
  const syncWidth = (panel: HTMLElement, recordId: NodeId): void => {
    syncSettingsWidth(panel, recordId, state, widthLimits(recordId));
  };
  const searchKey = (kind: SettingsTreeKind, pipeId: NodeId): string =>
    `${kind}:${pipeId}`;
  const searchers = new Map<string, AsyncTreeSearcher>();

  const ensureSearcher = (kind: SettingsTreeKind, pipeId: NodeId): AsyncTreeSearcher => {
    const key = searchKey(kind, pipeId);
    let searcher = searchers.get(key);
    if (!searcher) {
      const scope =
        kind === "tabs"
          ? ({ kind: "pipe-tabs", pipeId } as const)
          : ({ kind: "pipe-layers", pipeId } as const);
      const created = createAsyncTreeSearcher({
        getDoc: options.getDoc,
        scope,
        limit: 100,
        onResult: (result) => {
          if (searchers.get(key) !== created) return;
          state.treeSearch.set(key, {
            query: created.query,
            pending: false,
            result,
          });
          if (state.activePipeId === pipeId) options.callbacks.render();
        },
      });
      searcher = created;
      searchers.set(key, searcher);
    }
    return searcher;
  };

  const searchTree = (kind: SettingsTreeKind, pipeId: NodeId, query: string): void => {
    const key = searchKey(kind, pipeId);
    const searcher = ensureSearcher(kind, pipeId);
    searcher.setShowHidden(
      kind === "tabs" ? state.showHidden : state.layersShowsHidden(pipeId),
    );
    if (query.trim().length === 0) {
      searcher.cancel();
      state.treeSearch.set(key, {
        query,
        pending: false,
        result: { matches: [], visited: 0, truncated: false },
      });
      return;
    }
    state.treeSearch.set(key, { query, pending: true, result: null });
    searcher.search(query);
  };

  const cancelSearchersFor = (pipeId: NodeId): void => {
    for (const kind of ["tabs", "layers"] as const) {
      const key = searchKey(kind, pipeId);
      searchers.get(key)?.cancel();
      searchers.delete(key);
      state.resetSearch(key);
    }
    const tabsTree = state.tabsTrees.get(pipeId);
    if (tabsTree) tabsTree.query = "";
    const layersTree = state.layersTrees.get(pipeId);
    if (layersTree) layersTree.query = "";
  };

  const events = createSettingsEvents({
    state,
    getDoc: options.getDoc,
    t,
    onCommand: options.callbacks.onCommand,
    render: options.callbacks.render,
    setOpen: (pipeId) => setOpen(pipeId),
    activate: options.callbacks.activate,
    actions: options.callbacks.actions,
    searchTree,
    onEmbedTabSelect: (pipeId, tabId) => selectMountedTab(pipeId, tabId),
  });

  function focusOpenSettings(pipeId: NodeId): void {
    const panel = panels.get(pipeId);
    if (!panel) return;
    const active = panel.querySelector<HTMLElement>(
      '.nl-settings-embed-tab.is-active, [data-settings-embed-tab][aria-current="true"], [data-settings-embed-tab][aria-selected="true"]',
    );
    (active ?? panel).focus({ preventScroll: true });
  }

  function restoreSettingsFocus(closedPipeId: NodeId): void {
    const groupHeader = Array.from(
      root.querySelectorAll<HTMLElement>("[data-single-tab-group]"),
    ).find((item) => item.dataset.singleTabGroup === closedPipeId);
    if (groupHeader) {
      groupHeader.focus({ preventScroll: true });
      return;
    }
    const label = Array.from(
      root.querySelectorAll<HTMLElement>(".nl-pipe-strip-label"),
    ).find((item) => item.dataset.pipeId === closedPipeId);
    if (label) {
      label.focus({ preventScroll: true });
      return;
    }
    const currentDoc = options.getDoc();
    const activeLayerNow = activeLayer(currentDoc);
    const activePane =
      activeLayerNow && isLayerLive(activeLayerNow) ? activeLayerNow.activePaneId : null;
    if (activePane) {
      const paneEl = options.callbacks.paneElement(activePane);
      if (paneEl) paneEl.focus({ preventScroll: true });
    }
  }

  function containsFocus(): boolean {
    const active = doc.activeElement;
    return active instanceof HTMLElement && active.closest(".nl-pipe-settings") !== null;
  }

  function toggle(pipeId: NodeId): void {
    const node = options.getDoc().nodes[pipeId];
    if (!node || node.kind !== "pipe") return;
    const closing = state.activePipeId === pipeId;
    const focusWasInside = containsFocus();
    const prev = state.activePipeId;
    state.activePipeId = closing ? null : pipeId;
    state.selection.clear();
    options.callbacks.render();
    if (!closing) focusOpenSettings(pipeId);
    else if (focusWasInside && prev !== null) restoreSettingsFocus(prev);
  }

  function setOpen(pipeId: NodeId | null): void {
    if (pipeId !== null) {
      const node = options.getDoc().nodes[pipeId];
      if (!node || node.kind !== "pipe") return;
      if (state.activePipeId !== pipeId) state.selection.clear();
    } else {
      state.selection.clear();
    }
    if (state.activePipeId === pipeId) return;
    const prev = state.activePipeId;
    const focusWasInside = containsFocus();
    state.activePipeId = pipeId;
    options.callbacks.render();
    if (pipeId !== null) focusOpenSettings(pipeId);
    else if (focusWasInside && prev !== null) restoreSettingsFocus(prev);
  }

  function openAtTab(pipeId: NodeId | null, tabId?: string): void {
    if (pipeId !== null && tabId !== undefined) {
      state.activeTab.set(pipeId, tabId);
      state.skipScrollMemory.add(pipeId);
    }
    setOpen(pipeId);
  }

  function closeForViewAction(): void {
    const active = doc.activeElement;
    if (active instanceof HTMLElement && active.closest(".nl-pipe-settings")) {
      root.focus({ preventScroll: true });
    }
    state.activePipeId = null;
    state.selection.clear();
    state.activeTab.clear();
  }

  function ensurePanel(record: SettingsPanelRecord): void {
    const open = state.activePipeId === record.id;
    record.el.classList.toggle("is-settings-open", open);
    record.strip?.classList.toggle("is-settings-open", open);
    const settingsLabel = record.strip?.querySelector<HTMLElement>(".nl-pipe-strip-label");
    if (settingsLabel) {
      settingsLabel.classList.toggle("is-active", open);
      settingsLabel.removeAttribute("aria-selected");
      settingsLabel.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) settingsLabel.setAttribute("aria-controls", settingsDomId(record.id));
      else settingsLabel.removeAttribute("aria-controls");
    }
    if (!open) {
      state.activeTab.delete(record.id);
      state.clearDetectorsFor(record.id);
      cancelSearchersFor(record.id);
      if (record.settings) {
        state.scrollMemory.set(record.id, readSettingsScroll(record.settings));
      }
      for (const cleanup of record.settingsCleanups) cleanup();
      record.settingsCleanups = [];
      if (record.settings) {
        record.settings.remove();
        record.settings = null;
        record.settingsKey = null;
        panels.delete(record.id);
      }
      return;
    }
    if (record.settings) return;
    const panel = el("div", {
      className: "nl-pipe-settings",
      attrs: {
        id: settingsDomId(record.id),
        "data-nl-part": "settings-panel",
        role: "region",
        tabindex: "-1",
        "data-pipe-id": record.id,
        "aria-label": t("dom.settings.ariaLabel"),
      },
    });
    panel.addEventListener("click", (event) =>
      events.click(event as MouseEvent, record.id, panel),
    );
    panel.addEventListener("change", (event) => events.change(event, record.id, panel));
    panel.addEventListener("input", (event) => events.input(event, record.id, panel));
    panel.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const active = doc.activeElement;
      if (active instanceof HTMLElement && form.contains(active)) active.blur();
    });
    record.el.appendChild(panel);
    record.settings = panel;
    record.settingsKey = null;
    panels.set(record.id, panel);
  }

  function renderPanel(record: SettingsPanelRecord): void {
    ensurePanel(record);
    const panel = record.settings;
    if (!panel) return;
    syncWidth(panel, record.id);
    const currentDoc = options.getDoc();
    const pipe = currentDoc.nodes[record.id];
    if (!pipe || pipe.kind !== "pipe") return;
    const layer = layerOfNode(currentDoc, record.id);
    const activePane = layer?.activePaneId ?? null;
    const children = pipe.children.filter((id) => currentDoc.nodes[id]);
    const activeChild =
      activePane !== null
        ? children.find(
            (id) => id === activePane || isAncestor(currentDoc, id, activePane),
          ) ?? null
        : null;
    const rootPipe = isRootPipe(currentDoc, record.id);
    const fillState = options.view.fillState(record.id);
    const expanded = options.view.isExpanded(record.id);
    const traits = resolvePipeTraits(currentDoc, record.id);
    const stripPosition = traits.stripPosition;
    // Host tabs (keys/import json) belong to the root niri pipe only; other
    // pipes expose just tabs + fields (plus a link back to root settings).
    const hostTabs = rootPipe
      ? options.host
          .tabs(pipe, { pipeId: record.id, root: rootPipe })
          .filter(
            (tab) =>
              tab &&
              tab.id &&
              tab.id !== "tabs" &&
              tab.id !== "layers" &&
              tab.id !== "fields",
          )
      : [];
    const allTabs: SettingsTabSnapshot[] = [
      { id: "tabs", label: t("dom.settings.tabs.list") },
      { id: "layers", label: t("dom.settings.tabs.layers") },
      { id: "fields", label: t("dom.settings.tabs.fields") },
      ...hostTabs.map((tab) => ({ id: tab.id, label: tab.label })),
    ];
    // Capture the current scroll anchor / relative offset before a rebuild so
    // switching flow between scroll-stack and tabs keeps the visible section
    // and offset instead of jumping to another pane.
    const flowAnchor = captureSettingsFlowAnchor(panel, state, record.id);
    const previousSettingsFlow = flowAnchor?.previousFlow ?? null;
    let activeTab = state.activeTab.get(record.id) ?? "tabs";
    if (!allTabs.some((tab) => tab.id === activeTab)) activeTab = "tabs";
    state.activeTab.set(record.id, activeTab);
    // Normalize the runtime order before computing the re-render key so a
    // fresh open does not trigger a second rebuild on the next resize/render.
    const normalizedOrder: Array<{ id: string; label: string }> = [];
    for (const id of state.paneOrder.get(record.id) ?? []) {
      const tab = allTabs.find((item) => item.id === id);
      if (tab && !normalizedOrder.includes(tab)) normalizedOrder.push(tab);
    }
    for (const tab of allTabs) {
      if (!normalizedOrder.includes(tab)) normalizedOrder.push(tab);
    }
    state.paneOrder.set(
      record.id,
      normalizedOrder.map((tab) => tab.id),
    );
    const settingsFlow: SettingsFlow = traits.flow === "tabs" ? "tabs" : "scroll";
    if (
      previousSettingsFlow !== null &&
      previousSettingsFlow !== settingsFlow &&
      flowAnchor?.anchorTab
    ) {
      state.pendingScrollAnchor.set(record.id, {
        tabId: activeTab,
        offset: flowAnchor.anchorOffset,
      });
    }
    const tabsTree = state.tabsTreeFor(record.id);
    const tabsKey = searchKey("tabs", record.id);
    const tabsSearch = state.treeSearchFor(tabsKey);
    const tabsModel = collectSettingsTabTreeModel(
      currentDoc,
      record.id,
      activePane,
      tabsTree,
      tabsSearch,
      {
        showHidden: state.showHidden,
        settingsTabs: normalizedOrder,
        settingsTitle: t("dom.settings.rows.settingsSelf"),
        activeSettingsTab: activeTab,
        syntheticExpanded: !state.treeCollapsed.has(SETTINGS_PIPE_ID),
      },
    );
    const allDescendantIds = tabsModel.descendantIds;
    const treeRows = tabsModel.rows;
    const layersTree = state.layersTreeFor(record.id);
    const layersKey = searchKey("layers", record.id);
    const layersShowHidden = state.layersShowsHidden(record.id);
    const layersSearch = state.treeSearchFor(layersKey);
    const layersModel = collectSettingsLayersModel(
      currentDoc,
      record.id,
      layersTree,
      layersShowHidden,
      layersSearch,
    );
    const layersKeyRows = layersModel.rows.map((row) =>
      settingsTreeRowFromLayout(currentDoc, row, {
        searchResult: layersTree.query.trim().length > 0,
      }),
    );
    const layersDetails = settingsLayersDetailTokens(currentDoc, layersModel.rows);
    state.pruneSelection(new Set(allDescendantIds));
    const key: SettingsRenderKey = {
      i18nRevision: options.i18nRevision(),
      activeTab,
      cameraCenter: options.view.cameraCenter(),
      order: normalizedOrder.map((tab) => tab.id),
      sizes: state.paneSizesFor(record.id),
      tabs: allTabs.map((tab) => ({ id: tab.id, label: tab.label })),
      label: pipe.label ?? "",
      color: pipe.color ?? "",
      activeChild,
      fillState,
      expanded,
      rootPipe,
      stripPosition,
      flow: traits.flow,
      resizeMode: traits.resizeMode,
      titleDoubleClick: traits.titleDoubleClick,
      gap: pipe.gap ?? null,
      maxLength: traits.maxLength,
      defaultLength: traits.defaultLength,
      fillMinLength: traits.fillMinLength,
      minLength: traits.minLength,
      newPaneType: traits.newPaneType,
      singleTabsBar: traits.singleTabsBar,
      doubleClickInterval: traits.doubleClickInterval,
      longPressDuration: traits.longPressDuration,
      dragOutPopout: traits.dragOutPopout,
      dragBackend: traits.dragBackend,
      inputPriority: `${traits.inputPriority.shortcuts.join(">")}|${traits.inputPriority.gestures.join(">")}`,
      showHidden: state.showHidden,
      ungroupable: resolvePipeUngroupable(pipe),
      tree: treeRows,
      treeHasMore: tabsModel.hasMore,
      treeQuery: tabsTree.query,
      treePending: tabsSearch.pending,
      treeSearchMeta:
        tabsSearch.result === null
          ? ""
          : tabsSearch.result.truncated
            ? "truncated"
            : String(tabsSearch.result.visited),
      treeCollapsed: state.collapsedTree(),
      layers: layersKeyRows,
      layersHasMore: layersModel.hasMore,
      layersQuery: layersTree.query,
      layersPending: layersSearch.pending,
      layersSearchMeta:
        layersSearch.result === null
          ? ""
          : layersSearch.result.truncated
            ? "truncated"
            : String(layersSearch.result.visited),
      layersShowHidden,
      layersDetails,
      fieldsState: (() => {
        const parent =
          resolveParentPipeTraits(currentDoc, record.id) ?? defaultPipeTraits(pipe.flowAxis);
        return [
          pipe.flowAxis,
          pipe.flow,
          pipe.gap,
          pipe.stripPosition,
          pipe.maxLength,
          pipe.defaultLength,
          pipe.fillMinLength,
          pipe.minLength,
          ...pipe.children.map((childId) =>
            currentDoc.nodes[childId]?.size === undefined
              ? "size:default"
              : `size:${String(currentDoc.nodes[childId]?.size)}`,
          ),
          pipe.newPaneType,
          pipe.autoCloseEmpty,
          pipe.resizeMode,
          pipe.titleDoubleClick,
          pipe.singleTabsBar,
          pipe.doubleClickInterval,
          pipe.longPressDuration,
          pipe.dragOutPopout,
          pipe.dragBackend,
          pipe.inputPriority,
          ...Object.values(traits),
          ...Object.values(parent),
          options.getGeometry().options.gap,
          resolveSingleTabsBar(currentDoc, record.id),
          resolveResizeMode(currentDoc, record.id),
          resolveTitleDoubleClick(currentDoc, record.id),
          resolveDragOutPopout(currentDoc, record.id),
          resolveDragBackend(currentDoc, record.id),
          resolveDoubleClickInterval(currentDoc, record.id),
          resolveLongPressDuration(currentDoc, record.id),
        ].map((value) => (value === undefined ? "undefined" : String(value)));
      })(),
      selection: [...state.selection].sort(),
      children: children.map((id) => {
        const node = currentDoc.nodes[id]!;
        return {
          id,
          kind: node.kind,
          title: node.kind === "pane" ? (node.title ?? "") : (node.label ?? ""),
        };
      }),
    };
    if (sameSettingsRenderKey(record.settingsKey, key) && panel.childElementCount > 0) return;
    // Preserve the embedded settings pipe's scroll positions across a rebuild
    // (e.g. a field/detector update) so camera/viewport never jumps back to the
    // start of the settings sections.
    const prevInnerBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-body",
    );
    const savedInnerScroll = prevInnerBody ? prevInnerBody.scrollTop : null;
    const prevEmbedBody = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-embed > .nl-pipe-body",
    );
    const savedEmbedScroll = prevEmbedBody ? prevEmbedBody.scrollTop : null;
    const prevSettingsTabs = panel.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
    );
    const savedTabsScrollLeft = prevSettingsTabs ? prevSettingsTabs.scrollLeft : 0;
    const prevSettingsTree = panel.querySelector<HTMLElement>(".nl-pipe-settings-tree");
    const savedTreeScroll = prevSettingsTree ? prevSettingsTree.scrollTop : 0;
    // Preserve keyboard focus + text selection across field/tree/form updates
    // instead of dropping focus to body (and letting applyDoc steal it back).
    const savedFocus = captureSettingsFocus(panel, doc);
    const previousScroll = readSettingsScroll(panel);
    if (panel.querySelector(".nl-pipe-settings-pipe")) {
      state.scrollMemory.set(record.id, previousScroll);
    }
    const rememberedScroll = state.scrollMemory.get(record.id) ?? null;
    const skipScrollMemory = state.skipScrollMemory.delete(record.id);
    record.settingsKey = key;
    for (const cleanup of record.settingsCleanups) cleanup();
    record.settingsCleanups = [];
    panel.replaceChildren();

    const orderedTabs = [...normalizedOrder];
    const rootId = rootPipe ? null : (layerOfNode(currentDoc, record.id)?.rootId ?? null);
    const paneSizeFor = (tabId: string): number | "fit" => {
      const saved = state.paneSizes.get(`${record.id}:${tabId}`);
      return typeof saved === "number" && Number.isFinite(saved) && saved > 0 ? saved : "fit";
    };
    let settingsDoc = buildSettingsLayoutDoc({
      targetPipe: pipe,
      resolvedFlow: settingsFlow,
      resolvedStripPosition: stripPosition,
      flowAxis: "y",
      tabs: orderedTabs.map((tab) => ({
        id: tab.id,
        title: tab.label,
        size: paneSizeFor(tab.id),
      })),
      activeTabId: activeTab,
      ...(pipe.label !== undefined ? { label: pipe.label } : {}),
    });

    const embed = el("div", {
      className: "nl-pipe nl-pipe-settings-embed",
      attrs: {
        role: "group",
        "data-nl-part": "settings-embed",
        "data-flow": "y",
        "data-flow-mode": "scroll",
        "data-strip-position": "bottom",
        "data-settings-embed": "true",
        "data-protected": "true",
      },
    });
    const embedBody = el("div", {
      className: "nl-pipe-body",
      attrs: { "data-flow": "y" },
    });
    const embedTrack = el("div", { className: "nl-pipe-track nl-settings-stage" });
    const innerWrap = el("div", { className: "nl-settings-inner-wrap" });
    const mountContainer = el("div");
    innerWrap.appendChild(mountContainer);
    for (const side of ["left", "right"] as const) {
      innerWrap.appendChild(
        el("div", {
          className: "nl-settings-width-handle",
          attrs: {
            role: "separator",
            "aria-orientation": "vertical",
            tabindex: "0",
            "data-settings-width-handle": side,
            "aria-label": t("dom.settings.widthHandle.ariaLabel"),
            title: t("dom.settings.widthHandle.title"),
          },
        }),
      );
    }
    embedTrack.appendChild(innerWrap);
    embedBody.appendChild(embedTrack);
    embed.appendChild(embedBody);
    panel.appendChild(embed);

    const headerSize = options.getGeometry().options.headerSize || 34;
    const targetHeight =
      record.el.getBoundingClientRect().height || win.innerHeight || 720;
    const availableHeight = Math.max(160, Math.floor(targetHeight - headerSize));
    mountContainer.style.height = px(availableHeight);
    innerWrap.style.height = px(availableHeight);

    const fieldsContext: SettingsFieldsContext = {
      doc: options.getDoc,
      t,
      detectorState: state.detectorState,
      paneTypes: () => options.host.paneTypes(),
      gap: options.getGeometry().options.gap,
      fillEstimate: (pipeId) => {
        const box = options.getGeometry().byId.get(pipeId);
        const target = options.getDoc().nodes[pipeId];
        if (!box || !target || target.kind !== "pipe") return null;
        return {
          extent: target.flowAxis === "x" ? box.inner.width : box.inner.height,
          gap: box.gap ?? 0,
        };
      },
      onCommand: options.callbacks.onCommand,
      render: options.callbacks.render,
    };
    if (rootPipe) {
      fieldsContext.renderPreferences = (slot) =>
        options.host.renderPreferences(pipe, slot, {
          pipeId: record.id,
          root: rootPipe,
        });
    }

    const renderPaneContent = (tabId: string, slot: HTMLElement): void | (() => void) => {
      if (tabId === "tabs") {
        return renderSettingsTabsSection(slot, {
          pipe,
          pipeId: record.id,
          children,
          activeChild,
          treeRows,
          allDescendantIds,
          state,
          t,
          rootPipe,
          fillState,
          expanded,
          cameraCenterMode: options.view.cameraCenter(),
          treeHasMore: tabsModel.hasMore,
          treeQuery: tabsTree.query,
          treePending: tabsSearch.pending,
          treeSearchMeta:
            tabsSearch.result === null
              ? ""
              : tabsSearch.result.truncated
                ? "truncated"
                : String(tabsSearch.result.visited),
          renderHostActions: (hostPipe, actionSlot, context) =>
            options.host.renderActions(hostPipe, actionSlot, context),
        });
      }
      if (tabId === "layers") {
        renderSettingsLayersPane(slot, {
          doc: currentDoc,
          pipeId: record.id,
          model: layersModel,
          showHidden: layersShowHidden,
          query: layersTree.query,
          search: layersSearch,
          t,
          getDoc: options.getDoc,
          tree: layersTree,
          getShowHidden: () => state.layersShowsHidden(record.id),
          setShowHidden: (value) => state.setLayersShowHidden(record.id, value),
          onCommands: (commands, label) => {
            for (const command of commands) {
              options.callbacks.onCommand(command);
            }
            options.callbacks.render();
            void label;
          },
        });
        return;
      }
      if (tabId === "fields") {
        return renderPipeFieldsPane(fieldsContext, slot, pipe, record.id);
      }
      const hostTab = hostTabs.find((item) => item.id === tabId);
      if (hostTab) {
        return hostTab.render(slot, { pipeId: record.id, root: rootPipe });
      }
      return;
    };

    const stripActions = (strip: HTMLElement): void | (() => void) => {
      if (rootPipe && options.callbacks.canResetAll) {
        strip.appendChild(
          el("button", {
            className: "nl-settings-reset-all",
            text: t("dom.settings.resetAll"),
            attrs: {
              type: "button",
              "data-settings-reset-all": "true",
              "data-no-drag": "true",
              "aria-label": t("dom.settings.resetAllAria"),
              title: t("dom.settings.resetAllAria"),
            },
          }),
        );
      }
      if (!rootPipe && rootId) {
        strip.appendChild(
          el("button", {
            className: "nl-settings-root-link",
            text: t("dom.settings.fields.rootLink"),
            attrs: {
              type: "button",
              "data-settings-root-link": rootId,
              "data-no-drag": "true",
              "aria-label": t("dom.settings.rootLinkAria"),
            },
          }),
        );
      }
    };

    let activeDoc = settingsDoc;
    let restoreNowImpl: () => void = () => {};
    let restoreActive = true;
    let restoreStable = 0;
    let restoreLastHeight = -1;
    let restoreTimer = 0;
    let restoreFrames = 0;
    const finishRestore = (): void => {
      if (!restoreActive) return;
      restoreActive = false;
      state.scrollSpySuppressed = false;
      state.restoringPipes.delete(record.id);
      state.pendingScrollAnchor.delete(record.id);
      if (restoreTimer) {
        win.clearTimeout?.(restoreTimer);
        restoreTimer = 0;
      }
      const body = panel.querySelector<HTMLElement>(
        ".nl-pipe-settings-pipe > .nl-pipe-body",
      );
      if (body) {
        win.requestAnimationFrame(() => {
          if (panel.isConnected) body.dispatchEvent(new Event("scroll"));
        });
      }
    };
    const cancelRestore = (): void => {
      if (!restoreActive) return;
      restoreActive = false;
      state.scrollSpySuppressed = false;
      state.restoringPipes.delete(record.id);
      state.pendingScrollAnchor.delete(record.id);
      if (restoreTimer) {
        win.clearTimeout?.(restoreTimer);
        restoreTimer = 0;
      }
    };
    state.scrollSpySuppressed = true;
    state.restoringPipes.add(record.id);
    const mountHandle = options.mountLayout(mountContainer, {
      doc: settingsDoc,
      embedded: true,
      settingsPanel: false,
      embeddedSettings: {
        targetPipeId: record.id,
        tabDomId: (tabId) =>
          options.domId("settings-tab", `${record.id}::${tabId}`),
        panelDomId: (tabId) =>
          options.domId("settings-panel", `${record.id}::${tabId}`),
        stripActions,
      },
      appearance: { i18n: options.i18n },
      geometry: {
        options: { padding: 0, scrollPadding: 0 },
      },
      interaction: false,
      hooks: {
        renderPane: (pane, slot) => {
          const paneType = pane.paneType ?? "";
          if (!paneType.startsWith("settings:")) return;
          const tabId = paneType.slice("settings:".length);
          return renderPaneContent(tabId, slot);
        },
      },
      callbacks: {
        onCommand: (command) => {
          if (validateCommand(activeDoc, command) !== null) return;
          const nextDoc = applyCommand(activeDoc, command);
          if (nextDoc === activeDoc) return;
          activeDoc = nextDoc;
          mountHandle.layout.update(nextDoc);
          if (mounted) mounted.doc = nextDoc;
        },
        onAfterRender: () => {
          if (!restoreActive) return;
          restoreNowImpl();
          restoreFrames += 1;
          const body = panel.querySelector<HTMLElement>(
            ".nl-pipe-settings-pipe > .nl-pipe-body",
          );
          const height = body ? body.scrollHeight : -1;
          if (height === restoreLastHeight) restoreStable += 1;
          else {
            restoreStable = 0;
            restoreLastHeight = height;
          }
          if (restoreStable >= 2 || restoreFrames >= 8) finishRestore();
        },
      },
    });

    const mountedEntry: MountedSettings = {
      pipeId: record.id,
      panel,
      embed,
      innerWrap,
      mountContainer,
      handle: mountHandle,
      doc: settingsDoc,
      cancelRestore,
    };
    mounted = mountedEntry;
    record.settingsCleanups.push(() => {
      cancelRestore();
      mountHandle.destroy();
      if (mounted === mountedEntry) mounted = null;
    });

    const settingsPanes = new Map<string, SettingsPaneEntry>();
    for (const tab of orderedTabs) {
      const paneEl = mountContainer.querySelector<HTMLElement>(
        `.nl-settings-pane[data-settings-panel="${tab.id}"]`,
      );
      const content = paneEl?.querySelector<HTMLElement>(
        ":scope > .nl-pane-body > .nl-pane-content",
      );
      const splitter = mountContainer.querySelector<HTMLElement>(
        `.nl-settings-splitter[data-settings-splitter="${tab.id}"]`,
      );
      if (paneEl && content && splitter) {
        settingsPanes.set(tab.id, { pane: paneEl, content, splitter });
      }
    }
    const embedTabs = mountContainer.querySelector<HTMLElement>(
      ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
    );
    if (embedTabs) {
      record.settingsCleanups.push(
        bindSettingsInteractions({
          root,
          win,
          recordId: record.id,
          panel,
          embed,
          innerWrap,
          embedTrack: mountContainer.querySelector<HTMLElement>(".nl-pipe-track") ?? mountContainer,
          orderedTabs,
          embedTabs,
          settingsPanes,
          state,
          widthLimits: () => widthLimits(record.id),
          syncWidth: () => syncWidth(panel, record.id),
          doubleClickInterval: () => resolveDoubleClickInterval(options.getDoc(), record.id),
          reorderPanes: (ids) => {
            const currentMounted = mounted;
            if (!currentMounted || currentMounted.pipeId !== record.id) return;
            let next = currentMounted.doc;
            for (let targetIndex = 0; targetIndex < ids.length; targetIndex += 1) {
              const paneId = `_settings:${ids[targetIndex]!}`;
              const rootNode = next.nodes._settings;
              if (!rootNode || rootNode.kind !== "pipe") break;
              const currentIndex = rootNode.children.indexOf(paneId);
              if (currentIndex < 0 || currentIndex === targetIndex) continue;
              const command: LayoutCommand = {
                type: "movePane",
                paneId,
                parentId: "_settings",
                index: targetIndex,
              };
              if (validateCommand(next, command) !== null) continue;
              next = applyCommand(next, command);
            }
            if (next === currentMounted.doc) return;
            currentMounted.doc = next;
            activeDoc = next;
            currentMounted.handle.layout.update(next);
          },
          resizePane: (tabId, size) => {
            const currentMounted = mounted;
            if (!currentMounted || currentMounted.pipeId !== record.id) return;
            const key = `${record.id}:${tabId}`;
            if (size === null) state.paneSizes.delete(key);
            else state.paneSizes.set(key, size);
            const paneId = `_settings:${tabId}`;
            const command: LayoutCommand = {
              type: "setNodeSize",
              nodeId: paneId,
              size: size === null ? "fit" : size,
            };
            if (validateCommand(currentMounted.doc, command) !== null) return;
            const next = applyCommand(currentMounted.doc, command);
            if (next === currentMounted.doc) return;
            currentMounted.doc = next;
            activeDoc = next;
            currentMounted.handle.layout.update(next);
          },
          onActiveTabChange: (tabId) => selectMountedTab(record.id, tabId),
        }),
      );
    }

    if (savedInnerScroll === null && activeTab !== orderedTabs[0]?.id) {
      win.requestAnimationFrame(() => {
        if (panel.isConnected) scrollSettingsTab(panel, activeTab);
      });
    }

    const restoreNow = (): void => {
      if (!panel.isConnected) return;
      restoreSettingsScroll({
        panel,
        settingsFlow,
        previousFlow: previousSettingsFlow,
        activeTab,
        anchorOffset: flowAnchor?.anchorOffset ?? 0,
        savedInnerScroll,
        savedEmbedScroll,
        savedTabsLeft: savedTabsScrollLeft,
        savedTreeTop: savedTreeScroll,
        remembered: rememberedScroll,
        skipMemory: skipScrollMemory,
      });
      const pendingAnchor = state.pendingScrollAnchor.get(record.id);
      const innerBody = panel.querySelector<HTMLElement>(
        ".nl-pipe-settings-pipe > .nl-pipe-body",
      );
      if (pendingAnchor && innerBody) {
        if (settingsFlow === "scroll") {
          const tabId = pendingAnchor.tabId ?? activeTab;
          const anchorPane = Array.from(
            panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
          ).find((pane) => pane.dataset.settingsPanel === tabId);
          if (anchorPane) {
            const paneTop =
              anchorPane.getBoundingClientRect().top -
              innerBody.getBoundingClientRect().top +
              innerBody.scrollTop;
            innerBody.scrollTop = Math.max(0, paneTop + pendingAnchor.offset);
          }
        } else {
          innerBody.scrollTop = Math.max(0, pendingAnchor.offset);
        }
      }
      restoreSettingsFocusSnapshot(panel, savedFocus);
    };
    restoreNowImpl = restoreNow;
    restoreNow();
    restoreTimer =
      win.setTimeout?.(() => {
        finishRestore();
      }, 220) ?? 0;
    win.requestAnimationFrame(() => {
      if (restoreActive) restoreNow();
      win.requestAnimationFrame(() => {
        if (restoreActive) restoreNow();
      });
    });
  }

  return {
    get openPipeId() {
      return state.activePipeId;
    },
    isOpen(pipeId) {
      return state.activePipeId === pipeId;
    },
    toggle,
    setOpen,
    openAtTab,
    closeForViewAction,
    renderPanel,
    destroy() {
      for (const searcher of searchers.values()) searcher.dispose();
      searchers.clear();
      state.resetForDestroy();
      panels.clear();
    },
  };
}
