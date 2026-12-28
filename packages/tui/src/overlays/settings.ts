/**
 * Built-in interactive Settings pipe overlay (tabs / preferences / history /
 * keys / import), mirroring the DOM settings panel headlessly.
 */
import {
  activeLayer,
  activePipeOf,
  applyCommand,
  buildSettingsLayoutDoc,
  validateCommand,
  SETTINGS_DOC_PANE_PREFIX,
  defaultPipeTraits,
  estimateFillVisibleCount,
  getPane,
  getPipe,
  getStack,
  isRootPipe,
  iterateLayoutTree,
  nextId,
  nodeDisplayTitle,
  resolveInheritedDefaultLength,
  resolveInheritedFillMinLength,
  resolveParentPipeTraits,
  resolvePipeTraits,
  resolvePipeUngroupable,
  resolveUiPreferences,
  serialize,
  takeTreePage,
  type LayoutDoc,
  type LayoutModifier,
  type LayoutTreeRow,
  type LayoutTreeScope,
  type NodeId,
  type Pipe,
  type StripPosition,
} from "@niri-layout/core";
import {
  buildScopedLayerButtons,
  queryTuiLayerPage,
} from "./layer-manager.ts";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect, TuiStyledRun } from "../frame.ts";
import { renderLayoutIntoRect } from "../render.ts";
import type { TuiHitMap, TuiPaneRenderContext } from "../types.ts";
import { resolvePipeAccentRgb, type TuiRgb, type TuiStyle, type TuiTheme } from "../theme.ts";
import type { TuiDensityName, TuiThemeName } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay } from "../width.ts";

export type SettingsTabId =
  | "tabs"
  | "layers"
  | "preferences"
  | "history"
  | "keys"
  | "import";

export interface SettingsOverlayState {
  open: boolean;
  pipeId: NodeId | null;
  activeTab: SettingsTabId;
  selectedIndex: number;
  scrollTop: number;
  showHidden: boolean;
  editingField?: { id: string; buffer: string } | null;
  keyFilter: string;
  capturingShortcutId?: string | null;
  importBuffer: string;
  importError?: string | null;
  /** Expanded rows for the lazy pipe-tabs tree. */
  tabsExpanded: Set<string>;
  layersExpanded: Set<string>;
  tabsTreeReady: boolean;
  layersTreeReady: boolean;
  tabsPageLimit: number;
  layersPageLimit: number;
  tabsSearch: string;
  layersSearch: string;
}

export interface SettingsHistoryEntryView {
  index: number;
  label: string;
  current: boolean;
}

export interface SettingsHistoryProvider {
  entries(): ReadonlyArray<SettingsHistoryEntryView>;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): void;
  redo(): void;
  jumpTo(index: number): void;
  syncHidden?: boolean;
  setSyncHidden?(value: boolean): void;
}

export interface SettingsShortcutView {
  id: string;
  label: string;
  keys: readonly string[];
  group?: string;
}

export interface SettingsShortcutProvider {
  list(): ReadonlyArray<SettingsShortcutView>;
  rebind(id: string, keys: readonly string[]): void;
  resetAll(): void;
  modifierKey?: LayoutModifier;
  setModifierKey?(mod: LayoutModifier): void;
}

export interface SettingsPreferenceProvider {
  theme: TuiThemeName | "auto";
  resolvedTheme: TuiThemeName;
  setTheme(value: TuiThemeName | "auto"): void;
  density: TuiDensityName | "auto";
  resolvedDensity: TuiDensityName;
  setDensity(value: TuiDensityName | "auto"): void;
  locale?: string;
  resolvedLocale?: string;
  setLocale?(value: string): void;
  onResetDefaults?(): void;
}

export interface SettingsSerializationProvider {
  exportJson(): string;
  importJson(raw: string): { ok: boolean; error?: string };
}

export interface SettingsOverlayProviders {
  history?: SettingsHistoryProvider;
  shortcuts?: SettingsShortcutProvider;
  preferences?: SettingsPreferenceProvider;
  serialization?: SettingsSerializationProvider;
}

export const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTabId; labelKey: string; fallback: string }> = [
  { id: "tabs", labelKey: "dom.settings.tabs.list", fallback: "tabs" },
  { id: "layers", labelKey: "dom.settings.tabs.layers", fallback: "layers" },
  { id: "preferences", labelKey: "dom.settings.tabs.fields", fallback: "preferences" },
  { id: "history", labelKey: "demo.historyPane.tag", fallback: "history" },
  { id: "keys", labelKey: "demo.settingsTabs.keys.label", fallback: "keys" },
  { id: "import", labelKey: "demo.settingsTabs.import.label", fallback: "import json" },
];

/** Root pipes expose every tab; nested pipes only tabs/layers/preferences. */
export function availableSettingsTabs(
  doc: LayoutDoc,
  pipeId: NodeId | null | undefined,
): ReadonlyArray<{ id: SettingsTabId; labelKey: string; fallback: string }> {
  if (pipeId && isRootPipe(doc, pipeId)) return SETTINGS_TABS;
  return SETTINGS_TABS.filter(
    (tab) => tab.id === "tabs" || tab.id === "layers" || tab.id === "preferences",
  );
}

export type SettingsRowKind =
  | "header"
  | "node"
  | "field"
  | "button"
  | "history"
  | "shortcut"
  | "checkbox"
  | "text";

export interface SettingsInlineAction {
  label: string;
  action: string;
  meta?: Record<string, unknown>;
  disabled?: boolean;
}

export interface SettingsRow {
  id: string;
  kind: SettingsRowKind;
  label: string;
  value?: string;
  indent?: number;
  action?: string;
  meta?: Record<string, unknown>;
  disabled?: boolean;
  editable?: boolean;
  cycle?: boolean;
  buttons?: readonly SettingsInlineAction[];
  /** Prefix region (indent + disclosure triangle) that toggles tree expansion. */
  prefix?: { action: string; meta?: Record<string, unknown>; width: number };
  /** Draw a colored swatch for the `■` marker in the row text. */
  swatch?: boolean;
  swatchColor?: string;
}

export type SettingsTraitName =
  | "flow"
  | "gap"
  | "stripPosition"
  | "maxLength"
  | "defaultLength"
  | "fillMinLength"
  | "minLength"
  | "newPaneType"
  | "autoCloseEmpty"
  | "resizeMode"
  | "titleDoubleClick"
  | "singleTabsBar"
  | "doubleClickInterval"
  | "longPressDuration"
  | "dragOutPopout"
  | "dragBackend"
  | "inputPriority";

export const SETTINGS_TRAITS: readonly SettingsTraitName[] = [
  "flow",
  "gap",
  "stripPosition",
  "maxLength",
  "defaultLength",
  "fillMinLength",
  "minLength",
  "newPaneType",
  "autoCloseEmpty",
  "resizeMode",
  "titleDoubleClick",
  "singleTabsBar",
  "doubleClickInterval",
  "longPressDuration",
  "dragOutPopout",
  "dragBackend",
  "inputPriority",
];

export const RESIZE_MODE_OPTIONS = ["push", "split"] as const;
export const TITLE_DOUBLE_CLICK_OPTIONS = ["niri", "web", "screen"] as const;
export const DRAG_OUT_POPOUT_OPTIONS = ["auto", "pip", "window", "tab", "none"] as const;
export const DRAG_BACKEND_OPTIONS = ["auto", "pointer", "native"] as const;
export const THEME_OPTIONS = ["auto", "day", "night", "warm"] as const;
export const DENSITY_OPTIONS = ["auto", "compact", "default", "touch"] as const;
export const LOCALE_OPTIONS = ["auto", "en_US", "zh_CN"] as const;
export const STRIP_POSITION_OPTIONS = ["bottom", "top", "left", "right"] as const;
export const FLOW_OPTIONS = ["scroll", "tabs"] as const;
export const FLOW_AXIS_OPTIONS = ["x", "y"] as const;
export const MODIFIER_OPTIONS: readonly LayoutModifier[] = ["Alt", "Control", "Meta"];

export function createSettingsOverlayState(): SettingsOverlayState {
  return {
    open: false,
    pipeId: null,
    activeTab: "tabs",
    selectedIndex: 0,
    scrollTop: 0,
    showHidden: false,
    editingField: null,
    keyFilter: "",
    capturingShortcutId: null,
    importBuffer: "",
    importError: null,
    tabsExpanded: new Set<string>(),
    layersExpanded: new Set<string>(),
    tabsTreeReady: false,
    layersTreeReady: false,
    tabsPageLimit: 60,
    layersPageLimit: 60,
    tabsSearch: "",
    layersSearch: "",
  };
}

function tr(i18n: I18n, key: string, fallback: string): string {
  const text = i18n.t(key);
  return text === key ? fallback : text;
}

function fmtAuto(i18n: I18n, value: string, resolved: string): string {
  if (value !== "auto") return value;
  const key = "dom.settings.fields.autoWith";
  const text = i18n.t(key, { value: resolved });
  return text === key ? `Auto (${resolved})` : text;
}

function fmtInherited(i18n: I18n, value: string): string {
  const key = "dom.settings.fields.inheritPlaceholder";
  const text = i18n.t(key, { value });
  return text === key ? `Inherited: ${value}` : text;
}

function traitValueLabel(trait: SettingsTraitName, value: unknown): string {
  if (trait === "fillMinLength") {
    if (value === null || value === undefined) return "None";
    const count = estimateFillVisibleCount(value as string, 0, 0);
    return count !== null ? `${String(value)} (≈${count})` : String(value);
  }
  if (trait === "maxLength" || trait === "minLength") {
    return value === null || value === undefined ? "Unlimited" : String(value);
  }
  if (trait === "autoCloseEmpty" || trait === "singleTabsBar") {
    return value === true ? "on" : "off";
  }
  if (trait === "inputPriority" && value && typeof value === "object") {
    const priority = value as { shortcuts: readonly string[]; gestures: readonly string[] };
    return `${priority.shortcuts.join(">")} | ${priority.gestures.join(">")}`;
  }
  if (value === null || value === undefined) return "default";
  return String(value);
}

function resolvedTraitValue(
  doc: LayoutDoc,
  pipeId: NodeId,
  trait: SettingsTraitName,
): unknown {
  const traits = resolvePipeTraits(doc, pipeId);
  return traits[trait];
}

function hasExplicitTrait(pipe: Pipe, trait: SettingsTraitName): boolean {
  return (pipe as unknown as Record<string, unknown>)[trait] !== undefined;
}

export function traitInitialEditBuffer(
  doc: LayoutDoc,
  pipeId: NodeId,
  trait: SettingsTraitName,
): string {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return "";
  const raw = (pipe as unknown as Record<string, unknown>)[trait];
  const value = raw !== undefined ? raw : resolvedTraitValue(doc, pipeId, trait);
  if (trait === "fillMinLength") {
    return value === null || value === undefined ? "none" : String(value);
  }
  if (trait === "maxLength" || trait === "minLength") {
    return value === null || value === undefined ? "" : String(value);
  }
  if (trait === "autoCloseEmpty" || trait === "singleTabsBar") {
    return value === true ? "true" : "false";
  }
  if (trait === "inputPriority" && value && typeof value === "object") {
    const priority = value as { shortcuts: readonly string[]; gestures: readonly string[] };
    return `${priority.shortcuts.join(">")}|${priority.gestures.join(">")}`;
  }
  if (value === null || value === undefined) return "";
  return String(value);
}

export function rootPipeIdOf(doc: LayoutDoc, fallbackId?: NodeId): NodeId | null {
  const active = activeLayer(doc) ?? doc.layers[doc.layers.length - 1];
  if (active && getPipe(doc, active.rootId)) return active.rootId;
  if (fallbackId && getPipe(doc, fallbackId)) return fallbackId;
  const pipe = activePipeOf(doc);
  if (pipe && isRootPipe(doc, pipe.id)) return pipe.id;
  for (const layer of [...doc.layers].reverse()) {
    if (getPipe(doc, layer.rootId)) return layer.rootId;
  }
  return null;
}

function targetPipeOf(doc: LayoutDoc, state: SettingsOverlayState): Pipe | null {
  return getPipe(doc, state.pipeId) ?? getPipe(doc, rootPipeIdOf(doc));
}

function collectAllTreeIds(
  doc: LayoutDoc,
  scope: LayoutTreeScope,
  showHidden: boolean,
): Set<string> {
  const expanded = new Set<string>();
  const iter = iterateLayoutTree(doc, {
    scope,
    expandAll: true,
    ...(showHidden ? { showHidden: true } : {}),
  });
  for (const row of iter) {
    if (row.hasChildren) {
      expanded.add(row.id);
      expanded.add(row.key);
    }
  }
  return expanded;
}

function treePageFor(
  doc: LayoutDoc,
  scope: LayoutTreeScope,
  expanded: Set<string>,
  showHidden: boolean,
  pageLimit: number,
  query: string,
): { rows: LayoutTreeRow[]; hasMore: boolean } {
  const limit = Math.max(1, Math.floor(Number.isFinite(pageLimit) ? pageLimit : 60));
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length > 0) {
    const filtered = (function* (): Generator<LayoutTreeRow> {
      const iter = iterateLayoutTree(doc, {
        scope,
        expandAll: true,
        ...(showHidden ? { showHidden: true } : {}),
      });
      for (const row of iter) {
        const paneId =
          row.kind === "pane"
            ? row.id
            : row.kind === "stack-item"
              ? row.paneId
              : undefined;
        const pane = paneId ? doc.nodes[paneId] : undefined;
        const paneType = pane?.kind === "pane" ? pane.paneType ?? "" : "";
        const haystack = `${row.label}\n${row.id}\n${paneType}`.toLowerCase();
        if (haystack.includes(trimmed)) yield row;
      }
    })();
    return takeTreePage(filtered, limit);
  }
  const iter = iterateLayoutTree(doc, {
    scope,
    expandedIds: expanded,
    ...(showHidden ? { showHidden: true } : {}),
  });
  return takeTreePage(iter, limit);
}

function treeRowNodeId(doc: LayoutDoc, row: LayoutTreeRow): NodeId {
  if (row.kind === "stack-item" && row.stackId) {
    const stack = getStack(doc, row.stackId);
    const item = stack?.items.find((entry) => entry.id === row.id);
    if (item) return item.nodeId;
  }
  return row.id;
}

function treeRowButtons(
  doc: LayoutDoc,
  row: LayoutTreeRow,
  scope: "tabs" | "layers",
): SettingsInlineAction[] {
  const buttons: SettingsInlineAction[] = [];
  if (scope === "tabs") {
    if (row.kind === "pipe") {
      if (!isRootPipe(doc, row.id)) {
        buttons.push({
          label: "⚙",
          action: "settingsNodeOpenPipe",
          meta: { pipeId: row.id },
        });
        buttons.push({
          label: "Open",
          action: "settingsNodeFocus",
          meta: { nodeId: row.id, pipeId: row.id },
        });
        buttons.push({
          label: "Ungroup",
          action: "settingsNodeDissolve",
          meta: { pipeId: row.id },
          disabled: !row.ungroupable,
        });
        buttons.push({
          label: "×",
          action: "settingsNodeClose",
          meta: { nodeId: row.id, kind: "pipe", pipeId: row.id },
          disabled: !row.closeable,
        });
      }
    } else if (row.kind === "pane") {
      buttons.push({
        label: "Open",
        action: "settingsNodeFocus",
        meta: { nodeId: row.id, paneId: row.id },
      });
      buttons.push({
        label: "×",
        action: "settingsNodeClose",
        meta: { nodeId: row.id, kind: "pane", paneId: row.id },
        disabled: !row.closeable,
      });
    } else if (row.kind === "stack-item") {
      const nodeId = treeRowNodeId(doc, row);
      buttons.push({
        label: "Open",
        action: "settingsNodeFocus",
        meta: {
          nodeId,
          ...(row.paneId ? { paneId: row.paneId } : {}),
        },
      });
      buttons.push({
        label: "×",
        action: "settingsNodeClose",
        meta: { nodeId, kind: doc.nodes[nodeId]?.kind === "pipe" ? "pipe" : "pane" },
        disabled: !row.closeable,
      });
    } else if (row.kind === "stack") {
      buttons.push({
        label: "Open",
        action: "settingsNodeFocus",
        meta: { nodeId: row.id },
      });
    }
    return buttons;
  }

  // Pipe-scoped layers manager controls (shared with global layer manager).
  return buildScopedLayerButtons(doc, row);
}

function buildTreeRows(
  doc: LayoutDoc,
  pipe: Pipe,
  state: SettingsOverlayState,
  scopeKind: "tabs" | "layers",
  i18n: I18n,
): SettingsRow[] {
  const isTabs = scopeKind === "tabs";
  const ready = isTabs ? state.tabsTreeReady : state.layersTreeReady;
  const scope: LayoutTreeScope =
    scopeKind === "tabs"
      ? { kind: "pipe-tabs", pipeId: pipe.id }
      : { kind: "pipe-layers", pipeId: pipe.id };
  if (!ready) {
    const next = collectAllTreeIds(doc, scope, state.showHidden);
    if (isTabs) {
      state.tabsExpanded = next;
      state.tabsTreeReady = true;
    } else {
      state.layersExpanded = next;
      state.layersTreeReady = true;
    }
  }
  const expandedSet = isTabs ? state.tabsExpanded : state.layersExpanded;
  const pageLimit = isTabs ? state.tabsPageLimit : state.layersPageLimit;
  const query = isTabs ? state.tabsSearch : state.layersSearch;
  const page = isTabs
    ? treePageFor(doc, scope, expandedSet, state.showHidden, pageLimit, query)
    : queryTuiLayerPage(doc, { kind: "pipe", pipeId: pipe.id }, {
        expandedKeys: expandedSet,
        pageLimit,
        query,
        showHidden: state.showHidden,
      });
  const rows: SettingsRow[] = [];
  for (const row of page.rows) {
    const triangle = row.hasChildren ? (row.expanded ? "▾" : "▸") : "•";
    let value: string;
    if (row.kind === "pipe") {
      value = `group · ${row.childCount}`;
    } else if (row.kind === "pane") {
      const node = doc.nodes[row.id];
      value = `pane · ${node?.kind === "pane" ? node.paneType ?? "custom" : "custom"}`;
    } else if (row.kind === "stack") {
      value = `stack · ${row.childCount}`;
    } else {
      value = `item · ${row.childCount}`;
    }
    const nodeId = treeRowNodeId(doc, row);
    const action =
      row.kind === "stack" || row.kind === "stack-item"
        ? "settingsNodeFocus"
        : row.kind === "pane"
          ? "settingsNodeFocus"
          : row.kind === "pipe" && !isRootPipe(doc, row.id)
            ? "settingsNodeFocus"
            : undefined;
    rows.push({
      id: `${scopeKind}:${row.key}`,
      kind: "node",
      label: `${triangle} ${row.label}`,
      value,
      indent: Math.max(0, row.depth) * (isTabs ? 1 : 1),
      ...(action ? { action } : {}),
      ...(row.hasChildren
        ? {
            prefix: {
              action: "settingsTreeToggle",
              meta: { scope: scopeKind, id: row.id, rowKey: row.key },
              width: Math.max(0, row.depth) * (isTabs ? 1 : 1) + 2,
            },
          }
        : {}),
      meta:
        row.kind === "pane"
          ? { nodeId: row.id, paneId: row.id, treeKind: row.kind }
          : {
              nodeId,
              pipeId: row.kind === "pipe" ? row.id : undefined,
              rowKey: row.key,
              treeKind: row.kind,
            },
      buttons: treeRowButtons(doc, row, scopeKind),
    });
  }
  if (page.hasMore) {
    rows.push({
      id: `${scopeKind}:load-more`,
      kind: "button",
      label: tr(i18n, "dom.settings.tree.loadMore", "Load more"),
      action: "settingsTreeLoadMore",
      meta: { scope: scopeKind },
    });
  }
  return rows;
}

function buildTabsRows(doc: LayoutDoc, pipe: Pipe, state: SettingsOverlayState, i18n: I18n): SettingsRow[] {
  const rows: SettingsRow[] = [];
  rows.push({
    id: "show-hidden",
    kind: "checkbox",
    label: tr(i18n, "dom.settings.footer.showHidden", "Show hidden (_)"),
    value: state.showHidden ? "[x]" : "[ ]",
    action: "settingsToggleHidden",
  });
  const root = isRootPipe(doc, pipe.id);
  rows.push({
    id: "addPane",
    kind: "button",
    label: `+ ${tr(i18n, "dom.settings.actions.addPane", "+ Pane").replace(/^\+?\s*/, "")}`,
    action: "settingsAddPane",
    meta: { pipeId: pipe.id },
  });
  rows.push({
    id: "add-group",
    kind: "button",
    label: `+ ${tr(i18n, "dom.settings.actions.addGroup", "Group")}`,
    action: "settingsAddGroup",
    meta: { pipeId: pipe.id },
  });
  if (!root) {
    const ungroupable = resolvePipeUngroupable(pipe);
    rows.push({
      id: "dissolve-target",
      kind: "button",
      label: tr(i18n, "dom.settings.actions.dissolve.label", "Ungroup"),
      action: "settingsNodeDissolve",
      meta: { pipeId: pipe.id },
      disabled: !ungroupable,
    });
  }
  rows.push({
    id: "settings-search",
    kind: "field",
    label: "/",
    value: state.tabsSearch || tr(i18n, "dom.settings.search.placeholder", "(filter)"),
    action: "settingsSearchEdit",
    editable: true,
  });
  const treeRows = buildTreeRows(doc, pipe, state, "tabs", i18n);
  rows.push(...treeRows);
  if (treeRows.length === 0) {
    rows.push({
      id: "empty-note",
      kind: "text",
      label: tr(i18n, "dom.settings.empty", "No panes here yet. Click + Pane."),
    });
  }
  return rows;
}

function buildLayersRows(doc: LayoutDoc, pipe: Pipe, state: SettingsOverlayState, i18n: I18n): SettingsRow[] {
  const rows: SettingsRow[] = [];
  rows.push({
    id: "show-hidden",
    kind: "checkbox",
    label: tr(i18n, "dom.settings.footer.showHidden", "Show hidden (_)"),
    value: state.showHidden ? "[x]" : "[ ]",
    action: "settingsToggleHidden",
  });
  rows.push({
    id: "layers-add-stack",
    kind: "button",
    label: tr(i18n, "dom.settings.layers.addStack", "+ Stack"),
    action: "settingsLayersAddStack",
    meta: { pipeId: pipe.id },
  });
  rows.push({
    id: "settings-search",
    kind: "field",
    label: "/",
    value: state.layersSearch || tr(i18n, "dom.settings.search.placeholder", "(filter)"),
    action: "settingsSearchEdit",
    editable: true,
  });
  rows.push(...buildTreeRows(doc, pipe, state, "layers", i18n));
  return rows;
}

function traitLabel(i18n: I18n, trait: SettingsTraitName): string {
  const map: Record<SettingsTraitName, [string, string]> = {
    flow: ["dom.settings.fields.flow", "Flow"],
    gap: ["dom.settings.fields.gap", "Gap"],
    stripPosition: ["dom.settings.fields.stripPosition", "Tabs bar edge"],
    maxLength: ["dom.settings.fields.maxLength", "Max size"],
    defaultLength: ["dom.settings.fields.defaultLength", "Default size"],
    fillMinLength: ["dom.settings.fields.fillMinLength", "Fill min length"],
    minLength: ["dom.settings.fields.minLength", "Min size"],
    newPaneType: ["dom.settings.fields.newPaneType", "New pane type"],
    autoCloseEmpty: ["dom.settings.fields.autoCloseEmpty", "Close pop-out when empty"],
    resizeMode: ["dom.settings.fields.resizeMode", "Edge drag resize"],
    titleDoubleClick: ["dom.settings.fields.titleDoubleClick", "Title double-click"],
    singleTabsBar: ["dom.settings.fields.singleTabsBar", "Tabs bar style"],
    doubleClickInterval: ["dom.settings.fields.doubleClickInterval", "Double-click speed (ms)"],
    longPressDuration: ["dom.settings.fields.longPressDuration", "Long-press delay (ms)"],
    dragOutPopout: ["dom.settings.fields.dragOutPopout", "Pop-out mode"],
    dragBackend: ["dom.settings.fields.dragBackend", "Drag engine"],
    inputPriority: ["dom.settings.fields.inputPriority", "Input priority"],
  };
  const [key, fallback] = map[trait];
  return tr(i18n, key, fallback);
}

function buildPreferencesRows(
  doc: LayoutDoc,
  pipe: Pipe,
  providers: SettingsOverlayProviders,
  i18n: I18n,
): SettingsRow[] {
  const rows: SettingsRow[] = [];
  const root = isRootPipe(doc, pipe.id);
  const parentTraits = resolveParentPipeTraits(doc, pipe.id);
  const fallbackTraits = defaultPipeTraits(pipe.flowAxis);
  const traits = resolvePipeTraits(doc, pipe.id);
  // Label + Color are pipe identity fields shown at the top of the same flat
  // list (no section headers or dividers).
  rows.push({
    id: `meta:${pipe.id}:label`,
    kind: "field",
    label: tr(i18n, "dom.settings.fields.label", "Label"),
    value: pipe.label ?? "",
    action: "settingsPipeMeta",
    meta: { pipeId: pipe.id, field: "label", explicit: pipe.label !== undefined },
    editable: true,
  });
  const colorLabel =
    typeof pipe.color === "string" && pipe.color.trim().length > 0
      ? pipe.color.trim()
      : "auto";
  rows.push({
    id: `meta:${pipe.id}:color`,
    kind: "field",
    label: tr(i18n, "dom.settings.fields.color", "Group color"),
    value: `■ ${colorLabel}`,
    action: "settingsPipeMeta",
    meta: { pipeId: pipe.id, field: "color", explicit: pipe.color !== undefined },
    editable: true,
    swatch: true,
    ...(pipe.color !== undefined ? { swatchColor: pipe.color } : {}),
    ...(pipe.color !== undefined
      ? {
          buttons: [
            {
              label: "↺",
              action: "settingsPipeMetaReset",
              meta: { pipeId: pipe.id, field: "color" },
            },
          ],
        }
      : {}),
  });
  // Non-inherited pipe flow axis (horizontal/vertical) sits right after the
  // group identity fields, before the inheritable traits list.
  rows.push({
    id: `meta:${pipe.id}:flowAxis`,
    kind: "field",
    label: tr(i18n, "dom.settings.fields.flowAxis", "Direction"),
    value:
      pipe.flowAxis === "y"
        ? tr(i18n, "dom.settings.fields.flowAxisY", "Vertical")
        : tr(i18n, "dom.settings.fields.flowAxisX", "Horizontal"),
    action: "settingsFlowAxis",
    meta: { pipeId: pipe.id, flowAxis: pipe.flowAxis },
    cycle: true,
  });
  // Unified flat inheritable traits list: no Global/Pipe or defaults section
  // split remains. Root host preferences append at the end of the same list.
  for (const trait of SETTINGS_TRAITS) {
    const explicit = hasExplicitTrait(pipe, trait);
    const resolved = traits[trait];
    const inheritedValue =
      trait === "defaultLength"
        ? resolveInheritedDefaultLength(doc, pipe.id)
        : trait === "fillMinLength"
          ? resolveInheritedFillMinLength(doc, pipe.id)
          : parentTraits
            ? parentTraits[trait]
            : fallbackTraits[trait];
    let display = traitValueLabel(trait, resolved);
    if (!root && !explicit) {
      display = `inherit (${traitValueLabel(trait, resolved)}) · ${fmtInherited(i18n, traitValueLabel(trait, inheritedValue))}`;
    } else if (!explicit) {
      display = `${display} (default)`;
    }
    const editable =
      trait === "gap" ||
      trait === "maxLength" ||
      trait === "defaultLength" ||
      trait === "fillMinLength" ||
      trait === "minLength" ||
      trait === "newPaneType" ||
      trait === "doubleClickInterval" ||
      trait === "longPressDuration";
    rows.push({
      id: `trait:${pipe.id}:${trait}`,
      kind: "field",
      label: traitLabel(i18n, trait),
      value: display,
      action: "settingsTrait",
      meta: { pipeId: pipe.id, trait, explicit },
      ...(editable ? { editable: true } : { cycle: true }),
      ...(explicit
        ? {
            buttons: [
              {
                label: "↺",
                action: "settingsTraitReset",
                meta: { pipeId: pipe.id, trait },
              },
            ],
          }
        : {}),
    });
  }
  const hasExplicitChildSize = pipe.children.some(
    (childId) => doc.nodes[childId]?.size !== undefined,
  );
  rows.push({
    id: `equalize:${pipe.id}`,
    kind: "button",
    label: tr(i18n, "dom.settings.fields.equalize", "Equalize"),
    action: "settingsEqualizePipe",
    meta: { pipeId: pipe.id },
    disabled: !hasExplicitChildSize,
  });
  if (root) {
    const pref = providers.preferences;
    const ui = resolveUiPreferences(doc);
    const prefUi = ui;
    const themeValue = pref?.theme ?? prefUi.theme;
    const resolvedTheme = pref?.resolvedTheme ?? (themeValue === "auto" ? "day" : themeValue);
    rows.push({
      id: "pref:theme",
      kind: "field",
      label: tr(i18n, "demo.preferences.theme", "Theme"),
      value: fmtAuto(i18n, themeValue, resolvedTheme),
      action: "settingsCyclePref",
      meta: { field: "theme" },
      cycle: true,
    });
    const densityValue = pref?.density ?? prefUi.density;
    const resolvedDensity = pref?.resolvedDensity ?? (densityValue === "auto" ? "default" : densityValue);
    rows.push({
      id: "pref:density",
      kind: "field",
      label: tr(i18n, "demo.preferences.density", "Density"),
      value: fmtAuto(i18n, densityValue, resolvedDensity),
      action: "settingsCyclePref",
      meta: { field: "density" },
      cycle: true,
    });
    const localeValue = pref?.locale ?? "auto";
    const resolvedLocale = pref?.resolvedLocale ?? i18n.locale;
    rows.push({
      id: "pref:locale",
      kind: "field",
      label: tr(i18n, "demo.preferences.language", "Language"),
      value: fmtAuto(i18n, localeValue, resolvedLocale),
      action: "settingsCyclePref",
      meta: { field: "locale" },
      cycle: true,
    });
    rows.push({
      id: "pref:dragPreview",
      kind: "field",
      label: tr(i18n, "demo.preferences.dragPreview", "Drag preview"),
      value: ui.dragPreview,
      action: "settingsCyclePref",
      meta: { field: "dragPreview" },
      cycle: true,
    });
    rows.push({
      id: "pref:flush",
      kind: "field",
      label: "Flush",
      value: ui.flush ? "on" : "off",
      action: "settingsCyclePref",
      meta: { field: "flush" },
      cycle: true,
    });
    rows.push({
      id: "reset-defaults",
      kind: "button",
      label: tr(i18n, "dom.settings.resetAll", "Reset all"),
      action: "settingsResetDefaults",
    });
  }
  return rows;
}

function buildHistoryRows(providers: SettingsOverlayProviders, i18n: I18n): SettingsRow[] {
  const rows: SettingsRow[] = [];
  const history = providers.history;
  if (!history) {
    rows.push({ id: "history-none", kind: "text", label: tr(i18n, "demo.historyPane.noEdits", "No edits yet") });
    return rows;
  }
  rows.push({ id: "hdr-history", kind: "header", label: tr(i18n, "demo.historyPane.tag", "history") });
  rows.push({
    id: "history-undo",
    kind: "button",
    label: tr(i18n, "demo.historyPane.undo", "↶ Undo"),
    action: "settingsHistoryUndo",
    disabled: !history.canUndo(),
  });
  rows.push({
    id: "history-redo",
    kind: "button",
    label: tr(i18n, "demo.historyPane.redo", "↷ Redo"),
    action: "settingsHistoryRedo",
    disabled: !history.canRedo(),
  });
  if (history.setSyncHidden) {
    rows.push({
      id: "history-sync",
      kind: "checkbox",
      label: tr(i18n, "demo.layers.meta.syncHidden", "Sync _ state"),
      value: history.syncHidden ? "[x]" : "[ ]",
      action: "settingsHistorySync",
    });
  }
  const entries = history.entries();
  if (entries.length === 0) {
    rows.push({
      id: "history-empty",
      kind: "text",
      label: tr(i18n, "demo.historyPane.empty", "Add, move, or resize a pane to see history here."),
    });
  }
  for (const entry of entries) {
    rows.push({
      id: `history:${entry.index}`,
      kind: "history",
      label: `${entry.current ? "●" : "○"} ${entry.label || `#${entry.index}`}`,
      ...(entry.current ? { value: "current" } : {}),
      action: "settingsHistoryJump",
      meta: { index: entry.index },
    });
  }
  return rows;
}

function buildKeysRows(
  state: SettingsOverlayState,
  providers: SettingsOverlayProviders,
  i18n: I18n,
  modifierFallback: LayoutModifier,
): SettingsRow[] {
  const rows: SettingsRow[] = [];
  const shortcuts = providers.shortcuts;
  const modifier = shortcuts?.modifierKey ?? modifierFallback;
  rows.push({ id: "hdr-keys", kind: "header", label: tr(i18n, "demo.shortcuts.title", "Keyboard shortcuts") });
  rows.push({
    id: "keys-modifier",
    kind: "field",
    label: tr(i18n, "demo.shortcuts.modifier.label", "Mod+ key"),
    value: modifier,
    action: "settingsModifier",
    meta: {},
    cycle: true,
  });
  rows.push({
    id: "keys-filter",
    kind: "field",
    label: tr(i18n, "demo.shortcuts.search.placeholder", "Search actions or keys…"),
    value: state.keyFilter || "(all)",
    action: "settingsKeyFilter",
    editable: true,
  });
  const filter = state.keyFilter.trim().toLowerCase();
  const list = shortcuts?.list() ?? [];
  const filtered = filter
    ? list.filter((entry) =>
        [entry.id, entry.label, entry.group ?? "", ...entry.keys]
          .join(" ")
          .toLowerCase()
          .includes(filter),
      )
    : list;
  if (filtered.length === 0) {
    rows.push({
      id: "keys-empty",
      kind: "text",
      label: list.length === 0
        ? "No shortcuts provider"
        : tr(i18n, "demo.shortcuts.empty", "No matching shortcuts."),
    });
  }
  for (const entry of filtered) {
    const capturing = state.capturingShortcutId === entry.id;
    const keys = capturing
      ? tr(i18n, "demo.shortcuts.key.recording", "Press keys… (Esc to cancel)")
      : entry.keys.length > 0
        ? entry.keys.join(" / ")
        : tr(i18n, "demo.shortcuts.key.unassigned", "Unassigned");
    rows.push({
      id: `shortcut:${entry.id}`,
      kind: "shortcut",
      label: entry.group ? `[${entry.group}] ${entry.label || entry.id}` : entry.label || entry.id,
      value: keys,
      action: "settingsShortcutRebind",
      meta: { id: entry.id },
    });
  }
  if (shortcuts) {
    rows.push({
      id: "keys-reset",
      kind: "button",
      label: tr(i18n, "demo.shortcuts.reset", "Reset all"),
      action: "settingsShortcutsReset",
    });
  }
  return rows;
}

function buildImportRows(
  doc: LayoutDoc,
  state: SettingsOverlayState,
  providers: SettingsOverlayProviders,
  i18n: I18n,
): SettingsRow[] {
  const rows: SettingsRow[] = [];
  let exported = "";
  try {
    exported = providers.serialization ? providers.serialization.exportJson() : serialize(doc);
  } catch {
    exported = "";
  }
  rows.push({ id: "hdr-export", kind: "header", label: "Export JSON" });
  rows.push({ id: "export-preview", kind: "text", label: exported });
  rows.push({ id: "hdr-import", kind: "header", label: tr(i18n, "demo.importSheet.title", "Import layout JSON") });
  rows.push({
    id: "import-buffer",
    kind: "field",
    label: "JSON",
    value: state.importBuffer,
    action: "settingsImportEdit",
    editable: true,
  });
  if (state.importError) {
    rows.push({ id: "import-error", kind: "text", label: state.importError });
  }
  rows.push({
    id: "import-apply",
    kind: "button",
    label: tr(i18n, "demo.importSheet.apply", "Import"),
    action: "settingsImportApply",
  });
  return rows;
}

export function buildSettingsRows(
  doc: LayoutDoc,
  state: SettingsOverlayState,
  providers: SettingsOverlayProviders = {},
  i18n?: I18n,
): SettingsRow[] {
  const activeI18n = i18n ?? ({
    t: (key: string) => key,
  } as Pick<I18n, "t">) as I18n;
  const pipe = targetPipeOf(doc, state);
  if (!pipe) return [];
  const available = availableSettingsTabs(doc, pipe.id);
  const activeTab = available.some((tab) => tab.id === state.activeTab)
    ? state.activeTab
    : "tabs";
  switch (activeTab) {
    case "tabs":
      return buildTabsRows(doc, pipe, state, activeI18n);
    case "layers":
      return buildLayersRows(doc, pipe, state, activeI18n);
    case "preferences":
      return buildPreferencesRows(doc, pipe, providers, activeI18n);
    case "history":
      return buildHistoryRows(providers, activeI18n);
    case "keys":
      return buildKeysRows(state, providers, activeI18n, providers.shortcuts?.modifierKey ?? "Alt");
    case "import":
      return buildImportRows(doc, state, providers, activeI18n);
  }
}

export function isSelectableSettingsRow(row: SettingsRow): boolean {
  return row.kind !== "header" && row.kind !== "text" && !row.disabled;
}

export function visibleSettingsRows(
  doc: LayoutDoc,
  state: SettingsOverlayState,
  providers: SettingsOverlayProviders = {},
  i18n?: I18n,
): SettingsRow[] {
  return buildSettingsRows(doc, state, providers, i18n).filter(
    (row) => state.showHidden || !row.id.includes(": _") && !row.label.includes("_settings"),
  );
}

export interface SettingsEmbeddedPanel {
  box: TuiRect;
  stripPosition?: StripPosition;
  flow?: "scroll" | "tabs";
}

export interface SettingsOverlayMetrics {
  box: TuiRect;
  contentRows: number;
  maxScroll: number;
  rows: SettingsRow[];
}

function modalBox(cols: number, rows: number): TuiRect {
  const width = Math.max(16, Math.min(Math.max(1, cols - 2), 82));
  const height = Math.max(6, Math.min(Math.max(6, rows - 2), 26));
  return {
    x: Math.max(0, Math.floor((cols - width) / 2)),
    y: Math.max(0, Math.floor((rows - height) / 2)),
    width,
    height,
  };
}

function clampBox(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute the embedded settings panel box inside/anchored to the target
 * pipe's inner rect, docked adjacent to its strip side. Never a centered modal.
 */
export function computeEmbeddedSettingsBox(
  inner: TuiRect,
  stripPosition: StripPosition,
  viewport: TuiRect,
): TuiRect {
  const vpX = viewport.x;
  const vpY = viewport.y;
  const vpW = Math.max(1, viewport.width);
  const vpH = Math.max(1, viewport.height);
  const maxW = Math.max(1, vpW - 2);
  const maxH = Math.max(1, vpH - 2);
  const minW = Math.min(maxW, 44);
  const minH = Math.min(maxH, 14);
  const innerW = Math.max(0, inner.width);
  const innerH = Math.max(0, inner.height);
  if (stripPosition === "left" || stripPosition === "right") {
    const desiredW = Math.round(Math.max(innerW, 1) * 0.55);
    const width = clampBox(Math.max(desiredW, minW), Math.min(minW, maxW), maxW);
    const height = clampBox(Math.max(innerH, minH), Math.min(minH, maxH), maxH);
    const rawX = stripPosition === "left" ? inner.x : inner.x + innerW - width;
    const x = clampBox(rawX, vpX, Math.max(vpX, vpX + vpW - width));
    const y = clampBox(inner.y, vpY, Math.max(vpY, vpY + vpH - height));
    return { x, y, width, height };
  }
  const minWidth = Math.min(minW, maxW);
  const width = clampBox(
    Math.max(innerW > 0 ? Math.min(innerW, maxW) : minWidth, minWidth),
    minWidth,
    maxW,
  );
  const desiredH = Math.round(Math.max(innerH, 1) * 0.8);
  const height = clampBox(Math.max(desiredH, minH), Math.min(minH, maxH), maxH);
  const x = clampBox(inner.x, vpX, Math.max(vpX, vpX + vpW - width));
  const rawY = stripPosition === "bottom" ? inner.y + innerH - height : inner.y;
  const y = clampBox(rawY, vpY, Math.max(vpY, vpY + vpH - height));
  return { x, y, width, height };
}

function isVerticalTabRail(
  stripPosition: StripPosition | undefined,
  box: TuiRect,
): boolean {
  return (
    (stripPosition === "left" || stripPosition === "right") &&
    box.height >= 12 &&
    box.width >= 48
  );
}

export function settingsOverlayMetrics(
  cols: number,
  rows: number,
  doc: LayoutDoc,
  state: SettingsOverlayState,
  providers: SettingsOverlayProviders = {},
  i18n?: I18n,
  embedded?: SettingsEmbeddedPanel,
): SettingsOverlayMetrics {
  const box = embedded ? embedded.box : modalBox(cols, rows);
  const vertical = isVerticalTabRail(embedded?.stripPosition, box);
  const contentRows = Math.max(1, box.height - (vertical ? 5 : 7));
  const list = buildSettingsRows(doc, state, providers, i18n);
  return {
    box,
    contentRows,
    maxScroll: Math.max(0, list.length - contentRows),
    rows: list,
  };
}

function tabLabel(i18n: I18n, tab: { labelKey: string; fallback: string }): string {
  return tr(i18n, tab.labelKey, tab.fallback);
}

function rowBaseText(row: SettingsRow, styleTheme: TuiTheme, selected: boolean): string {
  void styleTheme;
  void selected;
  const indent = " ".repeat(row.indent ?? 0);
  switch (row.kind) {
    case "checkbox":
      return `${indent}${row.value ?? "[ ]"} ${row.label}`;
    case "button":
      return `${indent}[ ${row.label} ]`;
    case "header":
      return `${indent}${row.label}`;
    case "history":
      return `${indent}${row.label}${row.value ? ` · ${row.value}` : ""}`;
    case "shortcut":
      return `${indent}${row.label} : ${row.value ?? "—"}`;
    case "node":
      return `${indent}${row.label}${row.value ? ` · ${row.value}` : ""}`;
    case "text":
      return `${indent}${row.label}${row.value ? ` ${row.value}` : ""}`;
    case "field":
      return `${indent}${row.label}: ${row.value ?? ""}`;
  }
}

function buildSettingsRowLines(
  rows: readonly SettingsRow[],
  scrollTop: number,
  lineCount: number,
  width: number,
  selectedIndex: number,
  editingId: string | null,
  editingBuffer: string,
  theme: TuiTheme,
): TuiStyledRun[][] {
  const out: TuiStyledRun[][] = [];
  const safeWidth = Math.max(1, width);
  for (let line = 0; line < lineCount; line += 1) {
    const rowIndex = scrollTop + line;
    const row = rows[rowIndex];
    if (!row) break;
    const selected = rowIndex === selectedIndex && isSelectableSettingsRow(row);
    const bg = selected ? theme.tabActiveBg : theme.overlayBg;
    const base: TuiStyle = {
      fg: row.disabled ? theme.muted : row.kind === "header" ? theme.accent : theme.fg,
      bg,
      ...(row.kind === "header" || selected ? { bold: true } : {}),
    };
    const buttonTexts = (row.buttons ?? []).map((button) => `[${button.label}]`);
    const buttonTotal = buttonTexts.reduce(
      (sum, text) => sum + stringDisplayWidth(text) + (sum > 0 ? 1 : 0),
      0,
    );
    const mainWidth = Math.max(0, safeWidth - (buttonTotal > 0 ? buttonTotal + 1 : 0));
    let mainText = rowBaseText(row, theme, selected);
    if (editingId === row.id) {
      const indent = " ".repeat(row.indent ?? 0);
      mainText = `${indent}${row.label}: [${editingBuffer}▏]`;
    }
    const shownMain = truncateDisplay(mainText, mainWidth, "…");
    const runs: TuiStyledRun[] = [];
    const push = (text: string, style: TuiStyle): void => {
      if (text.length === 0) return;
      runs.push({ text, ...style });
    };
    let used = 0;
    if (row.swatch) {
      const marker = shownMain.indexOf("■");
      if (marker >= 0) {
        const before = shownMain.slice(0, marker);
        const after = shownMain.slice(marker + 1);
        if (before) {
          push(before, base);
          used += stringDisplayWidth(before);
        }
        push("■", { ...base, fg: resolvePipeAccentRgb(row.swatchColor, theme), bold: true });
        used += 1;
        if (after) {
          push(after, base);
          used += stringDisplayWidth(after);
        }
      } else {
        push(shownMain, base);
        used += stringDisplayWidth(shownMain);
      }
    } else {
      push(shownMain, base);
      used += stringDisplayWidth(shownMain);
    }
    if (used < mainWidth) {
      push(" ".repeat(mainWidth - used), base);
      used = mainWidth;
    }
    if (buttonTexts.length > 0) {
      push(" ", base);
      used += 1;
      for (let index = 0; index < row.buttons!.length; index += 1) {
        const button = row.buttons![index]!;
        if (index > 0) {
          push(" ", base);
          used += 1;
        }
        const style: TuiStyle = {
          fg: button.disabled ? theme.muted : theme.accent,
          bg,
          bold: !button.disabled,
        };
        const text = `[${button.label}]`;
        push(text, style);
        used += stringDisplayWidth(text);
      }
    }
    if (used < safeWidth) push(" ".repeat(safeWidth - used), base);
    out.push(runs);
  }
  return out;
}

export function renderSettingsOverlay(
  grid: CellGrid,
  cols: number,
  rows: number,
  doc: LayoutDoc,
  state: SettingsOverlayState,
  hitMap: TuiHitMap,
  theme: TuiTheme,
  i18n: I18n,
  providers: SettingsOverlayProviders = {},
  embedded?: SettingsEmbeddedPanel,
): SettingsOverlayMetrics {
  const metrics = settingsOverlayMetrics(
    cols,
    rows,
    doc,
    state,
    providers,
    i18n,
    embedded,
  );
  const { box } = metrics;
  const pipe = targetPipeOf(doc, state);
  const accent: TuiRgb = pipe
    ? resolvePipeAccentRgb(pipe.color, theme)
    : theme.accent;
  grid.fill(box, " ", { fg: theme.fg, bg: theme.overlayBg });
  grid.box(box, { fg: accent, bg: theme.overlayBg }, "single");

  // Crisp pane-style header bar with target pipe accent. The header background
  // fills the entire top row (including border corners) so no dark gap remains
  // between the title and [Root]/[×].
  const headerBg = theme.paneHeaderBgActive;
  grid.fill(
    { x: box.x, y: box.y, width: box.width, height: 1 },
    " ",
    { fg: theme.fg, bg: headerBg },
  );
  grid.putChar(box.x, box.y, "┌", { fg: accent, bg: headerBg, bold: true });
  if (box.width >= 2) {
    grid.putChar(box.x + box.width - 1, box.y, "┐", {
      fg: accent,
      bg: headerBg,
      bold: true,
    });
  }
  const closeRect: TuiRect = {
    x: box.x + box.width - 4,
    y: box.y,
    width: 3,
    height: 1,
  };
  const nonRoot = Boolean(pipe && !isRootPipe(doc, pipe.id));
  let rootRect: TuiRect | null = null;
  if (nonRoot) {
    const rootWidth = 6;
    const rootX = closeRect.x - 1 - rootWidth;
    if (rootX >= box.x + 2) {
      rootRect = { x: rootX, y: box.y, width: rootWidth, height: 1 };
    }
  }
  const titleX = box.x + 2;
  const titleRightLimit = rootRect ? rootRect.x - 1 : closeRect.x - 1;
  const titleAvail = Math.max(0, titleRightLimit - titleX);
  const pipeLabel = pipe ? nodeDisplayTitle(doc, pipe.id) : "—";
  const settingsWord = tr(i18n, "dom.settings.rows.settingsSelf", "Settings");
  const titleRaw =
    box.width >= 50
      ? `⚙ ${pipeLabel} · ${settingsWord}`
      : `⚙ ${pipeLabel}`;
  const title = truncateDisplay(titleRaw, titleAvail, "…");
  grid.text(titleX, box.y, title, {
    fg: accent,
    bg: headerBg,
    bold: true,
  }, titleAvail);
  if (rootRect) {
    grid.text(rootRect.x, rootRect.y, "[Root]", {
      fg: theme.accent,
      bg: headerBg,
      bold: true,
    }, rootRect.width);
    hitMap.add({
      kind: "overlay",
      rect: rootRect,
      action: "settingsOpenRoot",
      meta: { overlay: "settings" },
    });
  }
  grid.text(closeRect.x, closeRect.y, "[×]", {
    fg: theme.danger,
    bg: headerBg,
    bold: true,
  });
  hitMap.add({
    kind: "overlay",
    rect: closeRect,
    action: "settingsClose",
    meta: { overlay: "settings" },
  });

  const tabs = availableSettingsTabs(doc, pipe?.id);
  const activeTab = tabs.some((tab) => tab.id === state.activeTab)
    ? state.activeTab
    : tabs[0]?.id ?? "tabs";
  const stripPosition =
    embedded?.stripPosition ?? (pipe ? resolvePipeTraits(doc, pipe.id).stripPosition : "bottom");
  const verticalRail = isVerticalTabRail(stripPosition, box);
  const subRect: TuiRect = {
    x: box.x + 1,
    y: box.y + 1,
    width: Math.max(1, box.width - 2),
    height: Math.max(1, box.height - 3),
  };
  const list = metrics.rows;
  const selectedIndex = list.length > 0
    ? Math.max(0, Math.min(list.length - 1, Math.floor(state.selectedIndex)))
    : 0;
  const scroll = Math.max(0, Math.min(metrics.maxScroll, Math.floor(state.scrollTop)));
  const editingId = state.editingField?.id ?? null;
  const editingBuffer = state.editingField?.buffer ?? "";
  let bodyRect: TuiRect | null = null;
  if (pipe && subRect.width > 0 && subRect.height > 0) {
    let settingsDoc = buildSettingsLayoutDoc({
      targetPipe: pipe,
      resolvedFlow: "tabs",
      resolvedStripPosition: stripPosition,
      flowAxis: "y",
      tabs: tabs.map((tab) => ({
        id: tab.id,
        title: tabLabel(i18n, tab),
        size: tab.id === activeTab ? ("fill" as const) : 0,
      })),
      label: pipeLabel,
    });
    const activePaneId = `${SETTINGS_DOC_PANE_PREFIX}${activeTab}`;
    const focusCommand = { type: "focusPane" as const, paneId: activePaneId };
    if (validateCommand(settingsDoc, focusCommand) === null) {
      settingsDoc = applyCommand(settingsDoc, focusCommand);
    }
    const headerSize = verticalRail ? 70 : 20;
    const sub = renderLayoutIntoRect(
      grid,
      hitMap,
      settingsDoc,
      subRect,
      {
        themeOverride: theme,
        density: "compact",
        cellWidthPx: 10,
        cellHeightPx: 20,
        i18n,
        layoutOptions: {
          padding: 0,
          scrollPadding: 0,
          gap: 0,
          headerSize,
          minPaneWidth: 0,
          minPaneHeight: 0,
          minPipeSize: 0,
        },
        hooks: {
          renderPaneLines: (ctx: TuiPaneRenderContext) => {
            if (ctx.pane.id !== activePaneId) return undefined;
            return buildSettingsRowLines(
              list,
              scroll,
              ctx.height,
              ctx.width,
              selectedIndex,
              editingId,
              editingBuffer,
              theme,
            );
          },
        },
      } as never,
      "settings",
    );
    const bodyHit = sub.hitMap
      .all()
      .find(
        (hit) =>
          hit.kind === "pane-body" &&
          (hit.paneId === activePaneId || hit.nodeId === activePaneId),
      );
    if (bodyHit) {
      bodyRect = {
        x: bodyHit.rect.x + subRect.x,
        y: bodyHit.rect.y + subRect.y,
        width: bodyHit.rect.width,
        height: bodyHit.rect.height,
      };
    } else {
      bodyRect = {
        x: subRect.x,
        y: subRect.y + (verticalRail ? 0 : 2),
        width: subRect.width,
        height: Math.max(1, subRect.height - (verticalRail ? 1 : 2)),
      };
    }
  }
  if (bodyRect) {
    const contentLeft = bodyRect.x;
    const contentTop = bodyRect.y;
    const contentWidth = bodyRect.width;
    const contentRows = bodyRect.height;
    const bodyBg = theme.overlayBg;
    for (let line = 0; line < contentRows; line += 1) {
      const rowIndex = scroll + line;
      const row = list[rowIndex];
      if (!row) break;
      const y = contentTop + line;
      const selected = rowIndex === selectedIndex && isSelectableSettingsRow(row);
      const baseBg = selected ? theme.tabActiveBg : bodyBg;
      const buttonTexts = (row.buttons ?? []).map((button) => `[${button.label}]`);
      const buttonTotal = buttonTexts.reduce(
        (sum, text) => sum + stringDisplayWidth(text) + (sum > 0 ? 1 : 0),
        0,
      );
      const mainWidth = Math.max(0, contentWidth - (buttonTotal > 0 ? buttonTotal + 1 : 0));
      let bx = contentLeft + contentWidth;
      const buttons = row.buttons ?? [];
      for (let index = buttons.length - 1; index >= 0; index -= 1) {
        const button = buttons[index]!;
        const text = `[${button.label}]`;
        const width = Math.max(1, stringDisplayWidth(text));
        bx -= width;
        if (bx < contentLeft + mainWidth) break;
        if (!button.disabled) {
          const meta = {
            ...(button.meta ?? {}),
            ...(row.meta ?? {}),
            rowIndex,
            rowId: row.id,
            overlay: "settings",
          };
          hitMap.add({
            kind: "overlay",
            rect: { x: bx, y, width, height: 1 },
            action: button.action,
            meta,
          });
        }
        bx -= 1;
      }
      if (row.action && !row.disabled) {
        const hitWidth =
          !row.buttons || row.buttons.length === 0
            ? contentWidth
            : Math.max(1, mainWidth > 0 ? mainWidth : contentWidth);
        hitMap.add({
          kind: "overlay",
          rect: {
            x: contentLeft,
            y,
            width: Math.max(1, Math.min(contentWidth, hitWidth)),
            height: 1,
          },
          action: row.action,
          meta: {
            ...(row.meta ?? {}),
            rowIndex,
            rowId: row.id,
            overlay: "settings",
          },
        });
      }
      if (row.prefix) {
        const prefixWidth = Math.max(
          0,
          Math.min(mainWidth, contentWidth, row.prefix.width),
        );
        if (prefixWidth > 0) {
          hitMap.add({
            kind: "overlay",
            rect: { x: contentLeft, y, width: prefixWidth, height: 1 },
            action: row.prefix.action,
            meta: {
              ...(row.prefix.meta ?? {}),
              rowIndex,
              rowId: row.id,
              overlay: "settings",
            },
          });
        }
      }
      void baseBg;
    }
  }

  const hintRow = box.y + box.height - 2;
  if (hintRow > box.y + 1) {
    const hint = truncateDisplay(
      verticalRail
        ? " / search · ↑↓ select · Enter act · Esc close "
        : " / search · Tab tabs · ↑↓ select · Enter act · ←→ cycle · Esc close ",
      Math.max(0, box.width - 4),
      "…",
    );
    grid.text(box.x + 2, hintRow, hint, {
      fg: theme.muted,
      bg: theme.overlayBg,
    }, Math.max(0, box.width - 4));
  }
  if (metrics.maxScroll > 0) {
    const contentTop = subRect.y + (verticalRail ? 0 : 2);
    const trackHeight = Math.max(1, metrics.contentRows);
    const thumbRow =
      contentTop + Math.round((scroll / metrics.maxScroll) * Math.max(0, trackHeight - 1));
    grid.putChar(box.x + box.width - 1, thumbRow, "█", {
      fg: accent,
      bg: theme.overlayBg,
    });
  }
  void getPane;
  void getStack;
  void nextId;
  void activeTab;
  return metrics;
}
