import type {
  GapValue,
  LayoutCommand,
  LayoutDoc,
  LayoutGeometry,
  LayoutTreeRow,
  NodeId,
  Pane,
  Pipe,
} from "@niri-layout/core";
import {
  createPane,
  createPipe,
  isAncestor,
  isHiddenId,
  layerOfNode,
  nodeDisplayTitle,
  resolveMaxLengthPx,
  resolvePaneCloseable,
  resolvePipeTraits,
  resolvePipeUngroupable,
  validateCommand,
} from "@niri-layout/core";
import { el, px, stripAxis } from "./dom.ts";
import type { LayoutI18n } from "./i18n.ts";
import type { CameraCenterMode } from "./mount-options.ts";
import type { PipeSettingsState, SettingsScrollSnapshot } from "./settings-state.ts";
import {
  collectLazyTreePage,
  type AsyncTreeSearchResult,
  type LazyTreeState,
} from "./tree-view.ts";

export type SettingsTranslate = LayoutI18n["t"];
export type SettingsFlow = "scroll" | "tabs";

/** Default fixed reading width of the centered inner settings pipe. */
export const DEFAULT_SETTINGS_WIDTH = 720;

/** Canonical hidden ID for the self-hosted settings pipe (`ungroupable: false`). */
export const SETTINGS_PIPE_ID: NodeId = "_settings";
export const SETTINGS_PANE_PREFIX = "_settings:";

export interface SettingsPipeModel {
  pipe: Pipe;
  panes: Pane[];
}

/**
 * Build the canonical protected core model for the settings pipe:
 * - `id: "_settings"`, `flowAxis: "y"`, `ungroupable: false`
 * - one `closeable: false` pane per settings tab (`_settings:<tabId>`)
 */
export function buildSettingsPipeModel(options: {
  tabs: ReadonlyArray<SettingsTabSnapshot>;
  label: string;
  flow: SettingsFlow;
  stripPosition: "bottom" | "top" | "left" | "right";
}): SettingsPipeModel {
  const tabs: SettingsTabSnapshot[] = [...options.tabs];
  if (!tabs.some((tab) => tab.id === "layers")) {
    const fieldsIndex = tabs.findIndex((tab) => tab.id === "fields");
    const tabsIndex = tabs.findIndex((tab) => tab.id === "tabs");
    const insertAt =
      fieldsIndex >= 0 ? fieldsIndex : tabsIndex >= 0 ? tabsIndex + 1 : tabs.length;
    tabs.splice(insertAt, 0, { id: "layers", label: "Layers" });
  }
  const panes = tabs.map((tab) =>
    createPane({
      id: `${SETTINGS_PANE_PREFIX}${tab.id}`,
      title: tab.label,
      paneType: `settings:${tab.id}`,
      closeable: false,
    }),
  );
  const pipe = createPipe({
    id: SETTINGS_PIPE_ID,
    flowAxis: "y",
    label: options.label,
    flow: options.flow,
    stripPosition: options.stripPosition,
    ungroupable: false,
    children: panes.map((pane) => pane.id),
  });
  return { pipe, panes };
}

export interface SettingsTabSnapshot {
  id: string;
  label: string;
}

export interface SettingsRenderKey {
  i18nRevision: number;
  activeTab: string;
  cameraCenter: CameraCenterMode;
  order: string[];
  sizes: Array<[string, number]>;
  tabs: SettingsTabSnapshot[];
  label: string;
  color: string;
  activeChild: string | null;
  fillState: string;
  expanded: boolean;
  rootPipe: boolean;
  stripPosition: string;
  flow: string;
  resizeMode: string;
  titleDoubleClick: string;
  gap: GapValue | null;
  maxLength: string | null;
  defaultLength: string;
  minLength: string | null;
  newPaneType: string;
  inputPriority: string;
  singleTabsBar: boolean;
  doubleClickInterval: number;
  longPressDuration: number;
  dragOutPopout: string;
  dragBackend: string;
  showHidden: boolean;
  ungroupable: boolean;
  tree: SettingsTreeRow[];
  treeHasMore: boolean;
  treeQuery: string;
  treePending: boolean;
  treeSearchMeta: string;
  treeCollapsed: string[];
  layers: SettingsTreeRow[];
  layersHasMore: boolean;
  layersQuery: string;
  layersPending: boolean;
  layersSearchMeta: string;
  layersShowHidden: boolean;
  layersDetails: string[];
  fieldsState: string[];
  selection: string[];
  children: Array<{ id: string; kind: string; title: string }>;
}

export function sameSettingsRenderKey(
  a: SettingsRenderKey | null,
  b: SettingsRenderKey,
): boolean {
  if (!a) return false;
  if (
    a.i18nRevision !== b.i18nRevision ||
    a.activeTab !== b.activeTab ||
    a.cameraCenter !== b.cameraCenter ||
    a.label !== b.label ||
    a.color !== b.color ||
    a.activeChild !== b.activeChild ||
    a.fillState !== b.fillState ||
    a.expanded !== b.expanded ||
    a.rootPipe !== b.rootPipe ||
    a.stripPosition !== b.stripPosition ||
    a.flow !== b.flow ||
    a.resizeMode !== b.resizeMode ||
    a.titleDoubleClick !== b.titleDoubleClick ||
    a.gap !== b.gap ||
    a.maxLength !== b.maxLength ||
    a.defaultLength !== b.defaultLength ||
    a.minLength !== b.minLength ||
    a.newPaneType !== b.newPaneType ||
    a.inputPriority !== b.inputPriority ||
    a.singleTabsBar !== b.singleTabsBar ||
    a.doubleClickInterval !== b.doubleClickInterval ||
    a.longPressDuration !== b.longPressDuration ||
    a.dragOutPopout !== b.dragOutPopout ||
    a.dragBackend !== b.dragBackend ||
    a.showHidden !== b.showHidden ||
    a.ungroupable !== b.ungroupable
  ) {
    return false;
  }
  if (
    !sameSettingsTreeRows(a.tree, b.tree) ||
    a.treeHasMore !== b.treeHasMore ||
    a.treeQuery !== b.treeQuery ||
    a.treePending !== b.treePending ||
    a.treeSearchMeta !== b.treeSearchMeta ||
    a.treeCollapsed.length !== b.treeCollapsed.length ||
    a.treeCollapsed.some((value, index) => value !== b.treeCollapsed[index]) ||
    !sameSettingsTreeRows(a.layers, b.layers) ||
    a.layersHasMore !== b.layersHasMore ||
    a.layersQuery !== b.layersQuery ||
    a.layersPending !== b.layersPending ||
    a.layersSearchMeta !== b.layersSearchMeta ||
    a.layersShowHidden !== b.layersShowHidden ||
    a.layersDetails.length !== b.layersDetails.length ||
    a.layersDetails.some((value, index) => value !== b.layersDetails[index])
  ) {
    return false;
  }
  if (
    a.fieldsState.length !== b.fieldsState.length ||
    a.fieldsState.some((value, index) => value !== b.fieldsState[index])
  ) {
    return false;
  }
  if (
    a.order.length !== b.order.length ||
    a.order.some((value, index) => value !== b.order[index]) ||
    a.tabs.length !== b.tabs.length ||
    a.tabs.some(
      (tab, index) => tab.id !== b.tabs[index]!.id || tab.label !== b.tabs[index]!.label,
    ) ||
    a.selection.length !== b.selection.length ||
    a.selection.some((value, index) => value !== b.selection[index]) ||
    a.children.length !== b.children.length ||
    a.children.some(
      (child, index) =>
        child.id !== b.children[index]!.id ||
        child.kind !== b.children[index]!.kind ||
        child.title !== b.children[index]!.title,
    )
  ) {
    return false;
  }
  if (a.sizes.length !== b.sizes.length) return false;
  return a.sizes.every(
    ([key, value], index) =>
      key === b.sizes[index]![0] && value === b.sizes[index]![1],
  );
}

function isNodeRemovable(doc: LayoutDoc, nodeId: NodeId): boolean {
  const node = doc.nodes[nodeId];
  if (!node) return false;
  if (node.kind === "pane" && !resolvePaneCloseable(node)) return false;
  const cmd: LayoutCommand =
    node.kind === "pane"
      ? { type: "remove-pane", paneId: nodeId }
      : node.kind === "stack"
        ? { type: "remove-stack", stackId: nodeId }
        : { type: "remove-pipe", pipeId: nodeId };
  return validateCommand(doc, cmd) === null;
}

export function descendantIdsOf(
  doc: LayoutDoc,
  pipeId: NodeId,
  showHidden = false,
): NodeId[] {
  const out: NodeId[] = [];
  const collect = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (!node) return;
    if (node.kind === "pipe") {
      for (const childId of node.children) {
        if (!doc.nodes[childId]) continue;
        if (!showHidden && isHiddenId(childId)) continue;
        out.push(childId);
        collect(childId);
      }
      return;
    }
    if (node.kind === "stack") {
      for (const item of node.items) {
        if (!doc.nodes[item.nodeId]) continue;
        if (!showHidden && (isHiddenId(item.id) || isHiddenId(item.nodeId))) continue;
        out.push(item.nodeId);
        collect(item.nodeId);
      }
    }
  };
  collect(pipeId);
  return out;
}

export interface SettingsTreeRow {
  key: string;
  id: NodeId;
  kind: "pane" | "pipe" | "stack" | "stack-item" | "layer";
  title: string;
  depth: number;
  collapsed: boolean;
  activePath: boolean;
  childCount: number;
  hiddenPrefix: boolean;
  closeable: boolean;
  ungroupable: boolean;
  stackId?: NodeId;
  paneId?: NodeId;
  searchResult?: boolean;
  synthetic?: boolean;
  settingsTabId?: string;
}

export interface SettingsSearchSnapshot {
  query: string;
  pending: boolean;
  result: AsyncTreeSearchResult | null;
}

function sameSettingsTreeRows(
  a: ReadonlyArray<SettingsTreeRow>,
  b: ReadonlyArray<SettingsTreeRow>,
): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, index) => {
    const other = b[index]!;
    return (
      row.key === other.key &&
      row.id === other.id &&
      row.kind === other.kind &&
      row.title === other.title &&
      row.depth === other.depth &&
      row.collapsed === other.collapsed &&
      row.activePath === other.activePath &&
      row.childCount === other.childCount &&
      row.hiddenPrefix === other.hiddenPrefix &&
      row.closeable === other.closeable &&
      row.ungroupable === other.ungroupable &&
      (row.stackId ?? "") === (other.stackId ?? "") &&
      (row.paneId ?? "") === (other.paneId ?? "") &&
      Boolean(row.searchResult) === Boolean(other.searchResult) &&
      Boolean(row.synthetic) === Boolean(other.synthetic) &&
      (row.settingsTabId ?? "") === (other.settingsTabId ?? "")
    );
  });
}

export function settingsTreeRowFromLayout(
  doc: LayoutDoc,
  row: LayoutTreeRow,
  extra: Partial<SettingsTreeRow> = {},
): SettingsTreeRow {
  let id: string = row.id;
  let kind: SettingsTreeRow["kind"] = row.kind;
  let paneId = row.paneId;
  if (row.kind === "stack-item" && row.stackId) {
    const stack = doc.nodes[row.stackId];
    if (stack?.kind === "stack") {
      const item = stack.items.find((entry) => entry.id === row.id);
      const node = item ? doc.nodes[item.nodeId] : undefined;
      if (item && node) {
        id = item.nodeId;
        kind = node.kind;
        if (node.kind === "pane") paneId = node.id;
      }
    }
  }
  return {
    key: row.key,
    id,
    kind,
    title: row.label,
    depth: row.depth,
    collapsed: row.hasChildren && !row.expanded,
    activePath: row.activePath || row.active,
    childCount: row.childCount,
    hiddenPrefix: row.hiddenPrefix,
    closeable: row.closeable,
    ungroupable: row.ungroupable,
    ...(row.stackId !== undefined ? { stackId: row.stackId } : {}),
    ...(paneId !== undefined ? { paneId } : {}),
    ...extra,
  };
}

export interface CollectSettingsTabTreeOptions {
  showHidden?: boolean;
  settingsTabs?: ReadonlyArray<SettingsTabSnapshot>;
  settingsTitle?: string;
  activeSettingsTab?: string;
  syntheticExpanded?: boolean;
}

export interface SettingsTabTreeModel {
  rows: SettingsTreeRow[];
  hasMore: boolean;
  activePathKeys: Set<string>;
  descendantIds: NodeId[];
}

export function collectSettingsTabTreeModel(
  doc: LayoutDoc,
  pipeId: NodeId,
  activePane: NodeId | null,
  treeState: LazyTreeState,
  search: SettingsSearchSnapshot | undefined,
  options: CollectSettingsTabTreeOptions = {},
): SettingsTabTreeModel {
  const showHidden = options.showHidden === true;
  const descendantIds = descendantIdsOf(doc, pipeId, showHidden).filter((id) =>
    isNodeRemovable(doc, id),
  );
  const query = treeState.query.trim();
  if (query.length > 0) {
    const matches = search?.result?.matches ?? [];
    return {
      rows: matches.map((row) =>
        settingsTreeRowFromLayout(doc, row, { searchResult: true }),
      ),
      hasMore: false,
      activePathKeys: new Set<string>(),
      descendantIds,
    };
  }
  const page = collectLazyTreePage(
    doc,
    { kind: "pipe-tabs", pipeId },
    treeState,
    { showHidden },
  );
  const rows = page.rows.map((row) => {
    const activePath =
      row.activePath ||
      row.active ||
      (activePane !== null &&
        row.kind !== "stack-item" &&
        (row.id === activePane || isAncestor(doc, row.id, activePane)));
    return settingsTreeRowFromLayout(doc, row, { activePath });
  });
  if (showHidden && options.settingsTabs && options.settingsTabs.length > 0) {
    const expanded = options.syntheticExpanded !== false;
    rows.push({
      key: "synthetic:settings",
      id: SETTINGS_PIPE_ID,
      kind: "pipe",
      title: options.settingsTitle ?? SETTINGS_PIPE_ID,
      depth: 0,
      collapsed: !expanded,
      activePath: true,
      childCount: options.settingsTabs.length,
      hiddenPrefix: true,
      closeable: false,
      ungroupable: false,
      synthetic: true,
    });
    if (expanded) {
      for (const tab of options.settingsTabs) {
        rows.push({
          key: `synthetic:settings:${tab.id}`,
          id: `${SETTINGS_PANE_PREFIX}${tab.id}`,
          kind: "pane",
          title: tab.label,
          depth: 1,
          collapsed: false,
          activePath: options.activeSettingsTab === tab.id,
          childCount: 0,
          hiddenPrefix: true,
          closeable: false,
          ungroupable: true,
          synthetic: true,
          settingsTabId: tab.id,
        });
      }
    }
  }
  return { rows, hasMore: page.hasMore, activePathKeys: page.activePathKeys, descendantIds };
}

export interface CollectSettingsTreeOptions {
  showHidden?: boolean;
  settingsTabs?: ReadonlyArray<SettingsTabSnapshot>;
  settingsTitle?: string;
  activeSettingsTab?: string;
}

export function collectSettingsTree(
  doc: LayoutDoc,
  pipeId: NodeId,
  activePane: NodeId | null,
  isCollapsed: (id: NodeId) => boolean,
  options: CollectSettingsTreeOptions = {},
): { descendantIds: NodeId[]; rows: SettingsTreeRow[] } {
  const showHidden = options.showHidden === true;
  const descendantIds = descendantIdsOf(doc, pipeId, showHidden).filter((id) =>
    isNodeRemovable(doc, id),
  );
  const rows: SettingsTreeRow[] = [];
  const walkTree = (parentId: NodeId, depth: number): void => {
    const parent = doc.nodes[parentId];
    if (!parent) return;
    if (parent.kind === "pipe") {
      for (const childId of parent.children) {
        const child = doc.nodes[childId];
        if (!child) continue;
        if (!showHidden && isHiddenId(childId)) continue;
        const expandable = child.kind === "pipe" || child.kind === "stack";
        const collapsed = expandable && isCollapsed(childId);
        const activePath =
          activePane !== null &&
          (childId === activePane || isAncestor(doc, childId, activePane));
        const childCount =
          child.kind === "pipe"
            ? child.children.filter((id) => showHidden || !isHiddenId(id)).length
            : child.kind === "stack"
              ? child.items.filter(
                  (item) => showHidden || (!isHiddenId(item.id) && !isHiddenId(item.nodeId)),
                ).length
              : 0;
        rows.push({
          key: `node:${childId}`,
          id: childId,
          kind: child.kind,
          title: nodeDisplayTitle(doc, childId),
          depth,
          collapsed,
          activePath,
          childCount,
          hiddenPrefix: isHiddenId(childId),
          closeable: isNodeRemovable(doc, childId),
          ungroupable: child.kind === "pipe" ? resolvePipeUngroupable(child) : true,
        });
        if (expandable && !collapsed) walkTree(childId, depth + 1);
      }
      return;
    }
    if (parent.kind === "stack") {
      for (const item of parent.items) {
        const child = doc.nodes[item.nodeId];
        if (!child) continue;
        if (!showHidden && (isHiddenId(item.id) || isHiddenId(item.nodeId))) continue;
        const expandable = child.kind === "pipe" || child.kind === "stack";
        const collapsed = expandable && isCollapsed(item.nodeId);
        const activePath =
          activePane !== null &&
          (item.nodeId === activePane || isAncestor(doc, item.nodeId, activePane));
        const childCount =
          child.kind === "pipe"
            ? child.children.filter((id) => showHidden || !isHiddenId(id)).length
            : child.kind === "stack"
              ? child.items.filter(
                  (entry) => showHidden || (!isHiddenId(entry.id) && !isHiddenId(entry.nodeId)),
                ).length
              : 0;
        rows.push({
          key: `node:${item.nodeId}`,
          id: item.nodeId,
          kind: child.kind,
          title: item.name ?? nodeDisplayTitle(doc, item.nodeId),
          depth,
          collapsed,
          activePath,
          childCount,
          hiddenPrefix: isHiddenId(item.id) || isHiddenId(item.nodeId),
          closeable: isNodeRemovable(doc, item.nodeId),
          ungroupable: child.kind === "pipe" ? resolvePipeUngroupable(child) : true,
        });
        if (expandable && !collapsed) walkTree(item.nodeId, depth + 1);
      }
    }
  };
  walkTree(pipeId, 0);

  // When "Show hidden (_)" is enabled, surface the self-hosted `_settings` pipe
  // (`ungroupable: false`) and its `closeable: false` tab panes in the tree.
  if (showHidden && options.settingsTabs && options.settingsTabs.length > 0) {
    const collapsed = isCollapsed(SETTINGS_PIPE_ID);
    rows.push({
      key: "synthetic:settings",
      id: SETTINGS_PIPE_ID,
      kind: "pipe",
      title: options.settingsTitle ?? SETTINGS_PIPE_ID,
      depth: 0,
      collapsed,
      activePath: true,
      childCount: options.settingsTabs.length,
      hiddenPrefix: true,
      closeable: false,
      ungroupable: false,
      synthetic: true,
    });
    if (!collapsed) {
      for (const tab of options.settingsTabs) {
        rows.push({
          key: `synthetic:settings:${tab.id}`,
          id: `${SETTINGS_PANE_PREFIX}${tab.id}`,
          kind: "pane",
          title: tab.label,
          depth: 1,
          collapsed: false,
          activePath: options.activeSettingsTab === tab.id,
          childCount: 0,
          hiddenPrefix: true,
          closeable: false,
          ungroupable: true,
          synthetic: true,
          settingsTabId: tab.id,
        });
      }
    }
  }
  return { descendantIds, rows };
}

export interface SettingsPaneEntry {
  pane: HTMLElement;
  content: HTMLElement;
  splitter: HTMLElement;
}

export function settingsFlowMode(panel: HTMLElement): SettingsFlow {
  const inner = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe");
  return inner?.dataset.flowMode === "tabs" ? "tabs" : "scroll";
}

export function syncSettingsActive(panel: HTMLElement, tabId: string): void {
  const flowMode = settingsFlowMode(panel);
  for (const chip of panel.querySelectorAll<HTMLElement>("[data-settings-embed-tab]")) {
    const active = chip.dataset.settingsEmbedTab === tabId;
    chip.classList.toggle("is-active", active);
    if (flowMode === "tabs") {
      chip.setAttribute("role", "tab");
      chip.setAttribute("aria-selected", active ? "true" : "false");
      chip.removeAttribute("aria-current");
      chip.tabIndex = active ? 0 : -1;
    } else {
      chip.removeAttribute("role");
      chip.removeAttribute("aria-selected");
      chip.removeAttribute("tabindex");
      if (active) chip.setAttribute("aria-current", "true");
      else chip.removeAttribute("aria-current");
    }
  }
  for (const pane of panel.querySelectorAll<HTMLElement>(
    ".nl-settings-pane[data-settings-panel]",
  )) {
    const active = pane.dataset.settingsPanel === tabId;
    pane.classList.toggle("is-settings-focus", active);
    const hidden = flowMode === "tabs" && !active;
    pane.classList.toggle("is-tab-hidden", hidden);
    pane.setAttribute("aria-hidden", hidden ? "true" : "false");
    const splitter = panel.querySelector<HTMLElement>(
      `.nl-settings-splitter[data-settings-splitter="${pane.dataset.settingsPanel ?? ""}"]`,
    );
    splitter?.classList.toggle("is-tab-hidden", hidden);
  }
}

export function scrollSettingsTab(panel: HTMLElement, tabId: string): void {
  if (settingsFlowMode(panel) === "tabs") return;
  const body = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe > .nl-pipe-body");
  if (!body) return;
  const pane = Array.from(
    panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
  ).find((item) => item.dataset.settingsPanel === tabId);
  if (!pane) return;
  const bodyRect = body.getBoundingClientRect();
  const paneRect = pane.getBoundingClientRect();
  const targetTop = body.scrollTop + (paneRect.top - bodyRect.top);
  if (
    targetTop < body.scrollTop ||
    targetTop + paneRect.height > body.scrollTop + body.clientHeight
  ) {
    body.scrollTop = Math.max(0, targetTop - 2);
  }
}

export function readSettingsScroll(panel: HTMLElement): SettingsScrollSnapshot {
  const innerBody = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-pipe > .nl-pipe-body",
  );
  const embedBody = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-embed > .nl-pipe-body",
  );
  const tabs = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
  );
  const tree = panel.querySelector<HTMLElement>(".nl-pipe-settings-tree");
  return {
    innerTop: innerBody?.scrollTop ?? 0,
    embedTop: embedBody?.scrollTop ?? 0,
    tabsLeft: tabs?.scrollLeft ?? 0,
    tabsTop: tabs?.scrollTop ?? 0,
    treeTop: tree?.scrollTop ?? 0,
  };
}

export interface SettingsFlowAnchor {
  previousFlow: SettingsFlow;
  anchorTab: string | null;
  anchorOffset: number;
}

export function captureSettingsFlowAnchor(
  panel: HTMLElement,
  state: PipeSettingsState,
  recordId: NodeId,
): SettingsFlowAnchor | null {
  const prevFlowPipe = panel.querySelector<HTMLElement>(".nl-pipe-settings-pipe");
  if (!prevFlowPipe) return null;
  const previousFlow: SettingsFlow =
    prevFlowPipe.dataset.flowMode === "tabs" ? "tabs" : "scroll";
  let anchorTab: string | null = null;
  let anchorOffset = 0;
  const prevBody = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-pipe > .nl-pipe-body",
  );
  const prevPanes = Array.from(
    panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
  );
  if (prevBody && prevPanes.length > 0) {
    if (previousFlow === "scroll") {
      const bodyRect = prevBody.getBoundingClientRect();
      const threshold = bodyRect.top + Math.min(48, Math.max(0, bodyRect.height * 0.2));
      let anchor = prevPanes[0]!;
      for (const pane of prevPanes) {
        if (pane.getBoundingClientRect().top <= threshold) anchor = pane;
        else break;
      }
      anchorTab = anchor.dataset.settingsPanel ?? null;
      const paneTop =
        anchor.getBoundingClientRect().top - bodyRect.top + prevBody.scrollTop;
      anchorOffset = prevBody.scrollTop - paneTop;
    } else {
      anchorTab = state.activeTab.get(recordId) ?? null;
      anchorOffset = prevBody.scrollTop;
    }
  }
  if (anchorTab && previousFlow === "scroll") {
    state.activeTab.set(recordId, anchorTab);
  }
  return { previousFlow, anchorTab, anchorOffset };
}

export interface SettingsScrollRestoreInput {
  panel: HTMLElement;
  settingsFlow: SettingsFlow;
  previousFlow: SettingsFlow | null;
  activeTab: string;
  anchorOffset: number;
  savedInnerScroll: number | null;
  savedEmbedScroll: number | null;
  savedTabsLeft: number;
  savedTreeTop: number;
  remembered: SettingsScrollSnapshot | null;
  skipMemory: boolean;
}

export function restoreSettingsScroll(input: SettingsScrollRestoreInput): void {
  const {
    panel,
    settingsFlow,
    previousFlow,
    activeTab,
    anchorOffset,
    savedInnerScroll,
    savedEmbedScroll,
    savedTabsLeft,
    savedTreeTop,
    remembered,
    skipMemory,
  } = input;
  const nextInnerBody = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-pipe > .nl-pipe-body",
  );
  if (nextInnerBody) {
    let targetInnerScroll: number;
    if (savedInnerScroll === null) {
      targetInnerScroll =
        settingsFlow === "scroll" && !skipMemory && remembered
          ? remembered.innerTop
          : 0;
    } else if (previousFlow && previousFlow !== settingsFlow) {
      if (settingsFlow === "scroll") {
        const anchorPane = Array.from(
          panel.querySelectorAll<HTMLElement>(".nl-settings-pane[data-settings-panel]"),
        ).find((pane) => pane.dataset.settingsPanel === activeTab);
        if (anchorPane) {
          const paneTop =
            anchorPane.getBoundingClientRect().top -
            nextInnerBody.getBoundingClientRect().top +
            nextInnerBody.scrollTop;
          targetInnerScroll = paneTop + anchorOffset;
        } else {
          targetInnerScroll = savedInnerScroll;
        }
      } else {
        targetInnerScroll = anchorOffset;
      }
    } else {
      // Same flow: preserve the existing viewport offset in both modes.
      targetInnerScroll = savedInnerScroll;
    }
    nextInnerBody.scrollTop = Math.max(0, targetInnerScroll);
  }
  const nextEmbedBody = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-embed > .nl-pipe-body",
  );
  if (nextEmbedBody) {
    nextEmbedBody.scrollTop =
      savedEmbedScroll !== null
        ? savedEmbedScroll
        : !skipMemory && remembered
          ? remembered.embedTop
          : 0;
  }
  const nextSettingsTabs = panel.querySelector<HTMLElement>(
    ".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-pipe-strip-tabs",
  );
  const targetTabsLeft =
    savedTabsLeft > 0
      ? savedTabsLeft
      : !skipMemory && remembered
        ? remembered.tabsLeft
        : 0;
  if (nextSettingsTabs && targetTabsLeft > 0) nextSettingsTabs.scrollLeft = targetTabsLeft;
  const targetTabsTop = !skipMemory && remembered ? remembered.tabsTop : 0;
  if (nextSettingsTabs && targetTabsTop > 0) nextSettingsTabs.scrollTop = targetTabsTop;
  const nextSettingsTree = panel.querySelector<HTMLElement>(".nl-pipe-settings-tree");
  const targetTreeTop =
    savedTreeTop > 0
      ? savedTreeTop
      : !skipMemory && remembered
        ? remembered.treeTop
        : 0;
  if (nextSettingsTree && targetTreeTop > 0) nextSettingsTree.scrollTop = targetTreeTop;
}

export interface SettingsFocusSnapshot {
  path: number[];
  selectionStart?: number | null;
  selectionEnd?: number | null;
}

export function captureSettingsFocus(
  panel: HTMLElement,
  doc: Document,
): SettingsFocusSnapshot | null {
  const activeBefore = doc.activeElement;
  if (
    !(activeBefore instanceof HTMLElement) ||
    !panel.contains(activeBefore) ||
    activeBefore === panel
  ) {
    return null;
  }
  const path: number[] = [];
  let cursor: HTMLElement | null = activeBefore;
  while (cursor && cursor !== panel) {
    const parent: HTMLElement | null = cursor.parentElement;
    if (!parent) break;
    path.unshift(Array.prototype.indexOf.call(parent.children, cursor));
    cursor = parent;
  }
  const isText =
    activeBefore instanceof HTMLInputElement || activeBefore instanceof HTMLTextAreaElement;
  return {
    path,
    ...(isText
      ? {
          selectionStart: (activeBefore as HTMLInputElement | HTMLTextAreaElement)
            .selectionStart,
          selectionEnd: (activeBefore as HTMLInputElement | HTMLTextAreaElement)
            .selectionEnd,
        }
      : {}),
  };
}

export function restoreSettingsFocusSnapshot(
  panel: HTMLElement,
  saved: SettingsFocusSnapshot | null,
): void {
  if (!saved) return;
  let node: Element | null = panel;
  for (const index of saved.path) {
    node = node?.children[index] ?? null;
    if (!node) break;
  }
  if (!(node instanceof HTMLElement) || node === panel || !panel.contains(node)) return;
  node.focus({ preventScroll: true });
  if (
    (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
    saved.selectionStart !== undefined &&
    saved.selectionStart !== null
  ) {
    try {
      node.setSelectionRange(
        saved.selectionStart,
        saved.selectionEnd ?? saved.selectionStart,
      );
    } catch {
      // input type may not support selection ranges (e.g. number/checkbox)
    }
  }
}

export function settingsWidthLimits(
  doc: LayoutDoc,
  geometry: LayoutGeometry,
  container: HTMLElement,
  recordId: NodeId,
): { panelWidth: number; maxWidth: number } {
  const layer = layerOfNode(doc, recordId);
  const rootId = layer?.rootId ?? recordId;
  const rootBox = geometry.byId.get(rootId);
  const fallbackWidth = container.clientWidth || DEFAULT_SETTINGS_WIDTH;
  const panelWidth = Math.max(
    0,
    rootBox ? rootBox.inner.width + geometry.options.scrollPadding * 2 : fallbackWidth,
  );
  const maxLength = resolvePipeTraits(doc, rootId).maxLength;
  const rootVisibleHeight = rootBox
    ? rootBox.inner.height + geometry.options.scrollPadding * 2
    : geometry.options.viewportHeight;
  const cap = resolveMaxLengthPx(maxLength, panelWidth, geometry.options, {
    width: panelWidth,
    height: rootVisibleHeight,
  });
  const maxWidth = Math.max(0, Math.min(panelWidth, Number.isFinite(cap) ? cap : panelWidth));
  return { panelWidth, maxWidth };
}

export function syncSettingsWidth(
  panel: HTMLElement,
  recordId: NodeId,
  state: PipeSettingsState,
  limits: { panelWidth: number; maxWidth: number },
): void {
  const { panelWidth, maxWidth } = limits;
  const stored = state.paneWidths.get(recordId);
  const width = Math.max(0, Math.min(stored ?? DEFAULT_SETTINGS_WIDTH, maxWidth, panelWidth));
  panel.style.setProperty("--nl-settings-width", px(width));
  for (const handle of panel.querySelectorAll<HTMLElement>("[data-settings-width-handle]")) {
    handle.setAttribute("aria-valuemin", String(Math.round(Math.min(240, maxWidth))));
    handle.setAttribute("aria-valuemax", String(Math.round(maxWidth)));
    handle.setAttribute("aria-valuenow", String(Math.round(width)));
    handle.setAttribute("aria-valuetext", `${Math.round(width)}px`);
  }
}

export function settingsButton(
  action: string,
  text: string,
  extra: Record<string, string> = {},
): HTMLButtonElement {
  return el("button", {
    className: "nl-pipe-settings-btn",
    text,
    attrs: { type: "button", "data-settings-action": action, ...extra },
  }) as HTMLButtonElement;
}

export interface SettingsShellOptions {
  pipeId: NodeId;
  orderedTabs: ReadonlyArray<SettingsTabSnapshot>;
  activeTab: string;
  flow: SettingsFlow;
  stripPosition: string;
  rootPipe: boolean;
  rootId: NodeId | null;
  showResetAll: boolean;
  state: PipeSettingsState;
  domId(kind: string, key: string): string;
  t: SettingsTranslate;
}

export interface SettingsShell {
  embed: HTMLElement;
  innerWrap: HTMLElement;
  embedTrackInner: HTMLElement;
  embedTabs: HTMLElement;
  settingsPanes: Map<string, SettingsPaneEntry>;
}

export function createSettingsShell(options: SettingsShellOptions): SettingsShell {
  const {
    pipeId,
    orderedTabs,
    activeTab,
    flow,
    stripPosition,
    rootPipe,
    rootId,
    showResetAll,
    state,
    domId,
    t,
  } = options;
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
  const inner = el("div", {
    className: "nl-pipe nl-pipe-settings-pipe is-non-ungroupable",
    attrs: {
      role: "group",
      "data-nl-part": "settings-pipe",
      "data-node-id": SETTINGS_PIPE_ID,
      "data-ungroupable": "false",
      "data-flow": "y",
      "data-flow-mode": flow,
      "data-strip-position": stripPosition,
      "data-settings-embed": "pipe",
      "data-protected": "true",
    },
  });
  const embedBodyInner = el("div", {
    className: "nl-pipe-body",
    attrs: { "data-flow": "y" },
  });
  const embedTrackInner = el("div", { className: "nl-pipe-track nl-settings-track" });
  const settingsPanes = new Map<string, SettingsPaneEntry>();
  const settingsTabsMode = flow === "tabs";
  for (const tab of orderedTabs) {
    const selected = tab.id === activeTab;
    const hidden = settingsTabsMode && !selected;
    const tabDomId = domId("settings-tab", `${pipeId}::${tab.id}`);
    const panelDomId = domId("settings-panel", `${pipeId}::${tab.id}`);
    const pane = el("div", {
      className:
        "nl-pane nl-settings-pane is-non-closeable" +
        (selected ? " is-settings-focus" : "") +
        (hidden ? " is-tab-hidden" : ""),
      attrs: {
        id: panelDomId,
        ...(settingsTabsMode
          ? { role: "tabpanel", "aria-labelledby": tabDomId }
          : { role: "region", "aria-label": tab.label }),
        "data-settings-panel": tab.id,
        "data-closeable": "false",
        "data-protected": "true",
        "aria-hidden": hidden ? "true" : "false",
      },
    });
    const sizeKey = `${pipeId}:${tab.id}`;
    const savedSize = state.paneSizes.get(sizeKey);
    if (typeof savedSize === "number" && Number.isFinite(savedSize) && savedSize > 0) {
      pane.style.height = px(savedSize);
      pane.dataset.settingsResized = "true";
    }
    const paneBody = el("div", { className: "nl-pane-body" });
    const content = el("div", { className: "nl-pane-content nl-pipe-settings-panel" });
    paneBody.appendChild(content);
    const header = el("div", { className: "nl-pane-header" });
    header.appendChild(el("span", { className: "nl-pane-title", text: tab.label }));
    pane.append(paneBody, header);
    const splitter = el("div", {
      className: "nl-settings-splitter" + (hidden ? " is-tab-hidden" : ""),
      attrs: {
        role: "separator",
        "aria-orientation": "horizontal",
        tabindex: "0",
        "data-settings-splitter": tab.id,
        title: t("dom.splitter.tooltip.push"),
        "aria-label": t("dom.splitter.tooltip.push"),
      },
    });
    embedTrackInner.append(pane, splitter);
    settingsPanes.set(tab.id, { pane, content, splitter });
  }
  embedBodyInner.appendChild(embedTrackInner);

  const embedStrip = el("div", {
    className: "nl-pipe-strip",
    attrs: {
      role: settingsTabsMode ? "tablist" : "navigation",
      ...(settingsTabsMode
        ? {
            "aria-orientation":
              stripAxis(stripPosition) === "y" ? "vertical" : "horizontal",
          }
        : {}),
      "data-strip-position": stripPosition,
      "aria-label": t("dom.settings.tabsAriaLabel"),
    },
  });
  const embedTabs = el("div", { className: "nl-pipe-strip-tabs" });
  for (const tab of orderedTabs) {
    const selected = tab.id === activeTab;
    const tabDomId = domId("settings-tab", `${pipeId}::${tab.id}`);
    const panelDomId = domId("settings-panel", `${pipeId}::${tab.id}`);
    const button = el("button", {
      className: "nl-pipe-strip-tab nl-settings-embed-tab" + (selected ? " is-active" : ""),
      attrs: {
        type: "button",
        id: tabDomId,
        ...(settingsTabsMode
          ? {
              role: "tab",
              "aria-selected": selected ? "true" : "false",
              "aria-controls": panelDomId,
              tabindex: selected ? "0" : "-1",
            }
          : {
              ...(selected ? { "aria-current": "true" } : {}),
              "aria-controls": panelDomId,
            }),
        "data-settings-embed-tab": tab.id,
        "data-protected": "true",
        title: tab.label,
      },
    });
    button.appendChild(el("span", { className: "nl-pipe-strip-tab-text", text: tab.label }));
    embedTabs.appendChild(button);
  }
  embedStrip.appendChild(embedTabs);
  if (rootPipe && showResetAll) {
    embedStrip.appendChild(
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
    embedStrip.appendChild(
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
  inner.append(embedBodyInner, embedStrip);
  innerWrap.append(inner);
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
  embed.append(embedBody);
  return { embed, innerWrap, embedTrackInner, embedTabs, settingsPanes };
}

export interface SettingsTabsSectionOptions {
  pipe: Pipe;
  pipeId: NodeId;
  children: NodeId[];
  activeChild: NodeId | null;
  treeRows: ReadonlyArray<SettingsTreeRow>;
  allDescendantIds: ReadonlyArray<NodeId>;
  state: PipeSettingsState;
  t: SettingsTranslate;
  rootPipe: boolean;
  fillState: string;
  expanded: boolean;
  cameraCenterMode: CameraCenterMode;
  treeHasMore: boolean;
  treeQuery: string;
  treePending: boolean;
  treeSearchMeta: string;
  renderHostActions?: (
    pipe: Pipe,
    slot: HTMLElement,
    context: { pipeId: NodeId; root: boolean },
  ) => void | (() => void);
}

function createGearIcon(ownerDocument: Document): Element {
  const useSvg = typeof ownerDocument.createElementNS === "function";
  const svg = useSvg
    ? ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg")
    : ownerDocument.createElement("svg");
  svg.setAttribute("class", "nl-icon-gear");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = useSvg
    ? ownerDocument.createElementNS("http://www.w3.org/2000/svg", "path")
    : ownerDocument.createElement("path");
  path.setAttribute(
    "d",
    "M9.95 6.04L10.59 3.11L13.41 3.11L14.05 6.04L14.76 6.34L17.29 4.72L19.28 6.71L17.66 9.24L17.96 9.95L20.89 10.59L20.89 13.41L17.96 14.05L17.66 14.76L19.28 17.29L17.29 19.28L14.76 17.66L14.05 17.96L13.41 20.89L10.59 20.89L9.95 17.96L9.24 17.66L6.71 19.28L4.72 17.29L6.34 14.76L6.04 14.05L3.11 13.41L3.11 10.59L6.04 9.95L6.34 9.24L4.72 6.71L6.71 4.72L9.24 6.34Z",
  );
  const hole = useSvg
    ? ownerDocument.createElementNS("http://www.w3.org/2000/svg", "circle")
    : ownerDocument.createElement("circle");
  hole.setAttribute("cx", "12");
  hole.setAttribute("cy", "12");
  hole.setAttribute("r", "3");
  svg.appendChild(path);
  svg.appendChild(hole);
  return svg;
}

export function renderSettingsTabsSection(
  slot: HTMLElement,
  options: SettingsTabsSectionOptions,
): void | (() => void) {
  const {
    pipe,
    pipeId,
    children,
    activeChild,
    treeRows,
    allDescendantIds,
    state,
    t,
    rootPipe,
    fillState,
    expanded,
    cameraCenterMode,
    treeHasMore,
    treeQuery,
    treePending,
    treeSearchMeta,
    renderHostActions,
  } = options;
  const head = el("div", { className: "nl-pipe-settings-head" });
  const titleWrap = el("div", { className: "nl-pipe-settings-title-wrap" });
  titleWrap.append(
    el("strong", { className: "nl-pipe-settings-title", text: pipe.label ?? pipeId }),
    el("span", {
      className: "nl-pipe-settings-count",
      text: t("dom.settings.tabCount", { count: children.length }),
    }),
  );
  const headActions = el("div", { className: "nl-pipe-settings-head-actions" });
  headActions.append(
    settingsButton("rename", t("dom.settings.actions.rename")),
    settingsButton("add-pane", t("dom.settings.actions.addPane")),
  );
  head.append(titleWrap, headActions);
  slot.appendChild(head);

  const actions = el("div", { className: "nl-pipe-settings-actions" });
  const fullNiri = settingsButton(
    "fill-niri",
    t(
      fillState === "niri"
        ? "dom.settings.actions.fullNiri.exitLabel"
        : "dom.settings.actions.fullNiri.label",
    ),
    { title: t("dom.settings.actions.fullNiri.title") },
  );
  fullNiri.disabled = rootPipe;
  const webFill = settingsButton(
    "fill-web",
    t(
      fillState === "web"
        ? "dom.settings.actions.webFill.exitLabel"
        : "dom.settings.actions.webFill.label",
    ),
    { title: t("dom.settings.actions.webFill.title") },
  );
  const screen = settingsButton(
    "screen",
    t(
      fillState === "niri:screen"
        ? "dom.settings.actions.screen.exitLabel"
        : "dom.settings.actions.screen.label",
    ),
    { title: t("dom.settings.actions.screen.title") },
  );
  const expand = settingsButton(
    "expand",
    t(
      expanded
        ? "dom.settings.actions.expand.collapseLabel"
        : "dom.settings.actions.expand.label",
    ),
    { title: t("dom.settings.actions.expand.title") },
  );
  expand.disabled = rootPipe || children.length === 0;
  const center = settingsButton("center", t("dom.settings.actions.center.label"), {
    title: t("dom.settings.actions.center.title"),
  });
  center.disabled = children.length === 0;
  const centerFollow = settingsButton(
    "center-follow",
    t(
      cameraCenterMode === "continuous"
        ? "dom.settings.actions.centerFollow.exitLabel"
        : "dom.settings.actions.centerFollow.label",
    ),
    {
      title: t("dom.settings.actions.centerFollow.title"),
      "aria-pressed": cameraCenterMode === "continuous" ? "true" : "false",
    },
  );
  centerFollow.classList.toggle("is-active", cameraCenterMode === "continuous");
  const dissolve = settingsButton("dissolve", t("dom.settings.actions.dissolve.label"), {
    title: t("dom.settings.actions.dissolve.title"),
  });
  dissolve.disabled = rootPipe || !resolvePipeUngroupable(pipe);
  actions.append(fullNiri, webFill, screen, expand, center, centerFollow, dissolve);
  const hostCleanup = renderHostActions?.(pipe, actions, { pipeId, root: rootPipe });
  slot.appendChild(actions);

  const searchRow = el("div", { className: "nl-settings-tree-search-row" });
  const searchInput = el("input", {
    className: "nl-pipe-settings-field-control nl-settings-tree-search",
    attrs: {
      type: "search",
      placeholder: t("dom.settings.tree.searchPlaceholder"),
      "aria-label": t("dom.settings.tree.searchAria"),
      spellcheck: "false",
      autocomplete: "off",
      "data-settings-tree-search": "true",
    },
  }) as HTMLInputElement;
  searchInput.value = treeQuery;
  searchRow.appendChild(searchInput);
  slot.appendChild(searchRow);
  const trimmedQuery = treeQuery.trim();
  if (trimmedQuery.length > 0) {
    const statusText = treePending
      ? t("dom.settings.tree.searching")
      : treeSearchMeta === "truncated"
        ? t("dom.settings.tree.searchTruncated", { count: treeRows.length })
        : t("dom.settings.tree.resultCount", { count: treeRows.length });
    slot.appendChild(
      el("div", {
        className: "nl-pipe-settings-tree-status",
        text: statusText,
        attrs: { "data-settings-tree-status": "true" },
      }),
    );
  }

  const list = el("div", {
    className: "nl-pipe-settings-list nl-pipe-settings-tree",
    attrs: { role: "list", "aria-label": t("dom.settings.treeAriaLabel") },
  });
  if (treeRows.length === 0) {
    list.appendChild(
      el("div", {
        className: "nl-pipe-settings-empty",
        text:
          trimmedQuery.length > 0
            ? t("dom.settings.tree.noMatches")
            : t("dom.settings.empty"),
      }),
    );
  }
  for (const treeRow of treeRows) {
    const childId = treeRow.id;
    const title = treeRow.title;
    const row = el("div", {
      className:
        "nl-pipe-settings-row nl-pipe-settings-tree-row" +
        (treeRow.activePath ? " is-active-path" : "") +
        (childId === activeChild ? " is-active" : "") +
        (treeRow.kind === "pipe" ? " is-pipe" : "") +
        (treeRow.kind === "stack" ? " is-stack" : "") +
        (treeRow.hiddenPrefix ? " is-hidden-prefix" : "") +
        (!treeRow.closeable || !treeRow.ungroupable ? " is-protected" : ""),
      attrs: {
        role: "listitem",
        "data-child-id": childId,
        "data-child-kind": treeRow.kind,
        "data-child-depth": String(treeRow.depth),
        ...(treeRow.hiddenPrefix ? { "data-hidden-prefix": "true" } : {}),
        ...(treeRow.synthetic ? { "data-settings-synthetic": "true" } : {}),
        ...(treeRow.searchResult ? { "data-settings-search-result": "true" } : {}),
      },
    });
    row.style.setProperty("--_nl-settings-tree-depth", String(treeRow.depth));
    const expandable =
      !treeRow.synthetic &&
      !treeRow.searchResult &&
      (treeRow.kind === "pipe" ||
        treeRow.kind === "stack" ||
        treeRow.kind === "stack-item") &&
      treeRow.childCount > 0;
    if (expandable) {
      row.appendChild(
        el("button", {
          className: "nl-pipe-settings-tree-toggle",
          text: treeRow.collapsed ? "▸" : "▾",
          attrs: {
            type: "button",
            "data-settings-tree-toggle": childId,
            "data-settings-tree-key": treeRow.key,
            "aria-expanded": treeRow.collapsed ? "false" : "true",
            "aria-label": t(
              treeRow.collapsed
                ? "dom.settings.rows.expandGroupAria"
                : "dom.settings.rows.collapseGroupAria",
              { title },
            ),
          },
        }),
      );
    } else {
      row.appendChild(
        el("span", {
          className: "nl-pipe-settings-tree-spacer",
          attrs: { "aria-hidden": "true" },
        }),
      );
    }
    const check = el("input", {
      className: "nl-pipe-settings-check",
      attrs: {
        type: "checkbox",
        "data-settings-check": childId,
        "aria-label": t("dom.settings.rows.selectAria", { title }),
      },
    }) as HTMLInputElement;
    check.checked = !treeRow.synthetic && treeRow.closeable && state.selection.has(childId);
    check.disabled = Boolean(treeRow.synthetic) || !treeRow.closeable;
    const badge = el("span", {
      className: "nl-pipe-settings-badge",
      text: t(
        treeRow.kind === "pane"
          ? "dom.settings.rows.badgePane"
          : treeRow.kind === "stack"
            ? "dom.settings.rows.badgeStack"
            : treeRow.kind === "stack-item"
              ? "dom.settings.rows.badgeItem"
              : treeRow.kind === "layer"
                ? "dom.settings.rows.badgeLayer"
                : "dom.settings.rows.badgeGroup",
      ),
    });
    const name = el("span", {
      className: "nl-pipe-settings-name",
      text: title,
      attrs: { title },
    });
    row.append(check, badge, name);
    if (treeRow.hiddenPrefix) {
      row.appendChild(
        el("span", {
          className: "nl-pipe-settings-badge is-hidden-prefix",
          text: t("dom.settings.rows.badgeHidden"),
        }),
      );
    }
    if (!treeRow.closeable || !treeRow.ungroupable) {
      row.appendChild(
        el("span", {
          className: "nl-pipe-settings-badge is-protected",
          text: t("dom.settings.rows.badgeProtected"),
        }),
      );
    }
    if (treeRow.kind === "pipe" && !treeRow.synthetic) {
      const openPipe = el("button", {
        className: "nl-pipe-settings-open-pipe",
        attrs: {
          type: "button",
          "data-settings-open-pipe": childId,
          "aria-label": t("dom.settings.rows.openPipeSettingsAria", { title }),
          title: t("dom.settings.rows.openPipeSettingsTitle", { title }),
        },
      });
      openPipe.appendChild(
        createGearIcon(slot.ownerDocument ?? document),
      );
      row.appendChild(openPipe);
    }
    const focus = el("button", {
      className: "nl-pipe-settings-focus",
      text: t("dom.settings.rows.open"),
      attrs: {
        type: "button",
        ...(treeRow.settingsTabId
          ? { "data-settings-embed-tab": treeRow.settingsTabId }
          : { "data-settings-focus": childId }),
        "aria-label": t("dom.settings.rows.openAria", { title }),
      },
    });
    if (treeRow.synthetic && !treeRow.settingsTabId) focus.disabled = true;
    const close = el("button", {
      className: "nl-pipe-settings-close",
      text: t("dom.settings.rows.closeGlyph"),
      attrs: {
        type: "button",
        "data-settings-close": childId,
        "aria-label": t("dom.settings.rows.closeAria", { title }),
        title: t("dom.settings.rows.closeTitle", { title }),
      },
    });
    close.disabled = Boolean(treeRow.synthetic) || !treeRow.closeable;
    row.append(focus, close);
    list.appendChild(row);
  }
  slot.appendChild(list);
  if (trimmedQuery.length === 0 && treeHasMore) {
    slot.appendChild(
      el("button", {
        className: "nl-pipe-settings-btn nl-settings-tree-more",
        text: t("dom.settings.tree.loadMore"),
        attrs: {
          type: "button",
          "data-settings-tree-more": "true",
          "aria-label": t("dom.settings.tree.loadMore"),
        },
      }),
    );
  }

  const foot = el("div", { className: "nl-pipe-settings-foot" });
  const selectAllWrap = el("label", { className: "nl-pipe-settings-select-all" });
  const selectAll = el("input", {
    attrs: {
      type: "checkbox",
      "data-settings-select-all": "true",
      "aria-label": t("dom.settings.footer.selectAllAria"),
    },
  }) as HTMLInputElement;
  const selectedVisible = allDescendantIds.filter((id) => state.selection.has(id)).length;
  selectAll.checked =
    allDescendantIds.length > 0 && allDescendantIds.every((id) => state.selection.has(id));
  selectAll.indeterminate = selectedVisible > 0 && selectedVisible < allDescendantIds.length;
  selectAllWrap.append(selectAll, el("span", { text: t("dom.settings.footer.all") }));
  foot.appendChild(selectAllWrap);

  const showHiddenWrap = el("label", { className: "nl-pipe-settings-show-hidden" });
  const showHiddenCheck = el("input", {
    attrs: {
      type: "checkbox",
      "data-settings-show-hidden": "true",
      "aria-label": t("dom.settings.footer.showHiddenAria"),
    },
  }) as HTMLInputElement;
  showHiddenCheck.checked = state.showHidden;
  showHiddenWrap.append(
    showHiddenCheck,
    el("span", { text: t("dom.settings.footer.showHidden") }),
  );
  foot.appendChild(showHiddenWrap);

  const others = activeChild ? children.filter((id) => id !== activeChild) : [];
  const closeSelected = settingsButton("close-selected", t("dom.settings.footer.closeSelected"));
  closeSelected.disabled = selectedVisible === 0;
  const closeOthers = settingsButton("close-others", t("dom.settings.footer.closeOthers"));
  closeOthers.disabled = others.length === 0;
  const closeAll = settingsButton("close-all", t("dom.settings.footer.closeAll"));
  closeAll.disabled = children.length === 0;
  foot.append(closeSelected, closeOthers, closeAll);
  slot.appendChild(foot);
  return hostCleanup;
}
