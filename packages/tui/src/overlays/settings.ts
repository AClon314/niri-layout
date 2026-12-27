/**
 * Built-in interactive Settings pipe overlay (tabs / preferences / history /
 * keys / import), mirroring the DOM settings panel headlessly.
 */
import {
  activePipeOf,
  defaultPipeTraits,
  getPane,
  getPipe,
  getStack,
  isHiddenId,
  isRootPipe,
  nextId,
  nodeDisplayTitle,
  resolveDragBackend,
  resolveDragOutPopout,
  resolveDoubleClickInterval,
  resolveInputPriority,
  resolveLongPressDuration,
  resolvePaneCloseable,
  resolveParentPipeTraits,
  resolvePipeTraits,
  resolvePipeUngroupable,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveTitleDoubleClick,
  resolveUiPreferences,
  serialize,
  type LayoutDoc,
  type LayoutModifier,
  type NodeId,
  type Pipe,
  type StackNode,
} from "@niri-layout/core";
import type { I18n } from "@niri-layout/i18n";
import type { CellGrid, TuiRect } from "../frame.ts";
import type { TuiHitMap } from "../types.ts";
import type { TuiTheme } from "../theme.ts";
import type { TuiDensityName, TuiThemeName } from "../theme.ts";
import { stringDisplayWidth, truncateDisplay } from "../width.ts";

export type SettingsTabId = "tabs" | "preferences" | "history" | "keys" | "import";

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
  { id: "preferences", labelKey: "dom.settings.tabs.fields", fallback: "preferences" },
  { id: "history", labelKey: "demo.historyPane.tag", fallback: "history" },
  { id: "keys", labelKey: "demo.settingsTabs.keys.label", fallback: "keys" },
  { id: "import", labelKey: "demo.settingsTabs.import.label", fallback: "import json" },
];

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
}

export type SettingsTraitName =
  | "flow"
  | "gap"
  | "stripPosition"
  | "maxLength"
  | "defaultLength"
  | "minLength"
  | "newPaneType"
  | "autoCloseEmpty";

export const SETTINGS_TRAITS: readonly SettingsTraitName[] = [
  "flow",
  "gap",
  "stripPosition",
  "maxLength",
  "defaultLength",
  "minLength",
  "newPaneType",
  "autoCloseEmpty",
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
  if (trait === "maxLength" || trait === "minLength") {
    return value === null || value === undefined ? "Unlimited" : String(value);
  }
  if (trait === "autoCloseEmpty") return value === true ? "on" : "off";
  if (value === null || value === undefined) return trait === "gap" ? "default" : "default";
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
  if (trait === "maxLength" || trait === "minLength") {
    return value === null || value === undefined ? "" : String(value);
  }
  if (trait === "autoCloseEmpty") return value === false ? "false" : "true";
  if (value === null || value === undefined) return "";
  return String(value);
}

export function rootPipeIdOf(doc: LayoutDoc, fallbackId?: NodeId): NodeId | null {
  if (fallbackId && getPipe(doc, fallbackId)) return fallbackId;
  const pipe = activePipeOf(doc);
  if (pipe) return pipe.id;
  const activeRoot = doc.nodes[activePipeOf(doc)?.id ?? ""];
  void activeRoot;
  const layer = doc.layers.find((entry) => entry.id === doc.activeLayerId);
  if (layer && getPipe(doc, layer.rootId)) return layer.rootId;
  const root = doc.layers.at(-1)?.rootId;
  return root && getPipe(doc, root) ? root : null;
}

function targetPipeOf(doc: LayoutDoc, state: SettingsOverlayState): Pipe | null {
  return getPipe(doc, state.pipeId) ?? getPipe(doc, rootPipeIdOf(doc));
}

function buildTabsRows(doc: LayoutDoc, pipe: Pipe, state: SettingsOverlayState, i18n: I18n): SettingsRow[] {
  const rows: SettingsRow[] = [];
  rows.push({
    id: "show-hidden",
    kind: "checkbox",
    label: tr(i18n, "dom.settings.footer.showHidden", "Show hidden (_)"),
    value: state.showHidden ? "[x]" : "[ ]",
    action: "settings-toggle-hidden",
  });
  rows.push({
    id: "add-pane",
    kind: "button",
    label: `+ ${tr(i18n, "dom.settings.actions.addPane", "+ Pane").replace(/^\+?\s*/, "")}`,
    action: "settings-add-pane",
    meta: { pipeId: pipe.id },
  });
  const root = isRootPipe(doc, pipe.id);
  if (!root) {
    const ungroupable = resolvePipeUngroupable(pipe);
    rows.push({
      id: "dissolve-target",
      kind: "button",
      label: tr(i18n, "dom.settings.actions.dissolve.label", "Ungroup"),
      action: "settings-node-dissolve",
      meta: { pipeId: pipe.id },
      disabled: !ungroupable,
    });
  }
  const walkPipe = (current: Pipe, indent: number): void => {
    for (const childId of current.children) {
      if (!state.showHidden && isHiddenId(childId)) continue;
      const child = doc.nodes[childId];
      if (!child) continue;
      if (child.kind === "pane") {
        const closeable = resolvePaneCloseable(child);
        rows.push({
          id: `pane:${child.id}`,
          kind: "node",
          label: child.title?.trim() || child.id,
          value: `pane · ${child.paneType ?? "custom"}`,
          indent,
          action: "settings-node-focus",
          meta: { nodeId: child.id, paneId: child.id, pipeId: current.id },
          buttons: [
            {
              label: "×",
              action: "settings-node-close",
              meta: { nodeId: child.id, kind: "pane", paneId: child.id, pipeId: current.id },
              disabled: !closeable,
            },
          ],
        });
      } else if (child.kind === "pipe") {
        const ungroupable = resolvePipeUngroupable(child);
        rows.push({
          id: `pipe:${child.id}`,
          kind: "node",
          label: nodeDisplayTitle(doc, child.id),
          value: `group · ${child.flowAxis === "x" ? "horizontal" : "vertical"}`,
          indent,
          action: "settings-node-focus",
          meta: { nodeId: child.id, pipeId: child.id },
          buttons: [
            {
              label: "Ungroup",
              action: "settings-node-dissolve",
              meta: { pipeId: child.id },
              disabled: !ungroupable,
            },
            {
              label: "×",
              action: "settings-node-close",
              meta: { nodeId: child.id, kind: "pipe", pipeId: child.id },
              disabled: !ungroupable,
            },
          ],
        });
        walkPipe(child, indent + 2);
      } else if (child.kind === "stack") {
        rows.push({
          id: `stack:${child.id}`,
          kind: "node",
          label: child.label ?? child.id,
          value: `stack · ${child.items.length}`,
          indent,
          action: "settings-node-focus",
          meta: { nodeId: child.id, pipeId: current.id },
        });
        walkStack(child, indent + 2);
      }
    }
  };
  const walkStack = (stack: StackNode, indent: number): void => {
    for (const item of stack.items) {
      if (!state.showHidden && (isHiddenId(item.id) || isHiddenId(item.nodeId))) continue;
      const node = doc.nodes[item.nodeId];
      if (!node) continue;
      if (node.kind === "pane") {
        const closeable = resolvePaneCloseable(node);
        rows.push({
          id: `pane:${node.id}`,
          kind: "node",
          label: item.name?.trim() || node.title?.trim() || node.id,
          value: `pane · ${node.paneType ?? "custom"}`,
          indent,
          action: "settings-node-focus",
          meta: { nodeId: node.id, paneId: node.id, pipeId: stack.id },
          buttons: [
            {
              label: "×",
              action: "settings-node-close",
              meta: { nodeId: node.id, kind: "pane", paneId: node.id },
              disabled: !closeable,
            },
          ],
        });
      } else if (node.kind === "pipe") {
        walkPipe(node, indent);
      } else if (node.kind === "stack") {
        walkStack(node, indent + 2);
      }
    }
  };
  walkPipe(pipe, 0);
  if (rows.length <= (root ? 2 : 3)) {
    rows.push({
      id: "empty-note",
      kind: "text",
      label: tr(i18n, "dom.settings.empty", "No panes here yet. Click + Pane."),
    });
  }
  return rows;
}

function globalFieldRow(
  doc: LayoutDoc,
  i18n: I18n,
  field: string,
  labelKey: string,
  fallback: string,
  value: string,
  editable: boolean,
): SettingsRow {
  void doc;
  return {
    id: `global:${field}`,
    kind: "field",
    label: tr(i18n, labelKey, fallback),
    value,
    action: "settings-cycle-global",
    meta: { field },
    ...(editable ? { editable: true } : { cycle: true }),
  };
}

function traitLabel(i18n: I18n, trait: SettingsTraitName): string {
  const map: Record<SettingsTraitName, [string, string]> = {
    flow: ["dom.settings.fields.flow", "Flow"],
    gap: ["dom.settings.fields.gap", "Gap"],
    stripPosition: ["dom.settings.fields.stripPosition", "Tabs bar edge"],
    maxLength: ["dom.settings.fields.maxLength", "Max size"],
    defaultLength: ["dom.settings.fields.defaultLength", "Default size"],
    minLength: ["dom.settings.fields.minLength", "Min size"],
    newPaneType: ["dom.settings.fields.newPaneType", "New pane type"],
    autoCloseEmpty: ["dom.settings.fields.autoCloseEmpty", "Close pop-out when empty"],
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
  if (root) {
    rows.push({ id: "hdr-global", kind: "header", label: tr(i18n, "dom.settings.fields.sections.global", "Global") });
    rows.push(
      globalFieldRow(doc, i18n, "resizeMode", "dom.settings.fields.resizeMode", "Edge drag resize", resolveResizeMode(doc), false),
    );
    rows.push(
      globalFieldRow(doc, i18n, "titleDoubleClick", "dom.settings.fields.titleDoubleClick", "Title double-click", resolveTitleDoubleClick(doc), false),
    );
    rows.push(
      globalFieldRow(doc, i18n, "singleTabsBar", "dom.settings.fields.singleTabsBar", "Tabs bar style", resolveSingleTabsBar(doc) ? "single" : "perPipe", false),
    );
    const dragOutRaw = doc.dragOutPopout;
    const dragOutValue =
      dragOutRaw === "pip" || dragOutRaw === "window" || dragOutRaw === "tab" || dragOutRaw === "none"
        ? dragOutRaw
        : fmtAuto(i18n, "auto", resolveDragOutPopout(doc));
    rows.push(
      globalFieldRow(doc, i18n, "dragOutPopout", "dom.settings.fields.dragOutPopout", "Pop-out mode", dragOutValue, false),
    );
    rows.push(
      globalFieldRow(doc, i18n, "dragBackend", "dom.settings.fields.dragBackend", "Drag engine", resolveDragBackend(doc), false),
    );
    rows.push(
      globalFieldRow(doc, i18n, "doubleClickInterval", "dom.settings.fields.doubleClickInterval", "Double-click speed (ms)", String(resolveDoubleClickInterval(doc)), true),
    );
    rows.push(
      globalFieldRow(doc, i18n, "longPressDuration", "dom.settings.fields.longPressDuration", "Long-press delay (ms)", String(resolveLongPressDuration(doc)), true),
    );
    rows.push({ id: "hdr-prefs", kind: "header", label: tr(i18n, "dom.settings.tabs.fields", "Preferences") });
    const pref = providers.preferences;
    const ui = resolveUiPreferences(doc);
    const themeValue = pref?.theme ?? ui.theme;
    const resolvedTheme = pref?.resolvedTheme ?? (themeValue === "auto" ? "day" : themeValue);
    rows.push({
      id: "pref:theme",
      kind: "field",
      label: tr(i18n, "demo.preferences.theme", "Theme"),
      value: fmtAuto(i18n, themeValue, resolvedTheme),
      action: "settings-cycle-pref",
      meta: { field: "theme" },
      cycle: true,
    });
    const densityValue = pref?.density ?? ui.density;
    const resolvedDensity = pref?.resolvedDensity ?? (densityValue === "auto" ? "default" : densityValue);
    rows.push({
      id: "pref:density",
      kind: "field",
      label: tr(i18n, "demo.preferences.density", "Density"),
      value: fmtAuto(i18n, densityValue, resolvedDensity),
      action: "settings-cycle-pref",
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
      action: "settings-cycle-pref",
      meta: { field: "locale" },
      cycle: true,
    });
    rows.push({
      id: "reset-defaults",
      kind: "button",
      label: tr(i18n, "dom.settings.resetAll", "Reset all"),
      action: "settings-reset-defaults",
    });
  }

  rows.push({
    id: "hdr-traits",
    kind: "header",
    label: root
      ? tr(i18n, "dom.settings.fields.sections.inherited", "Defaults for child groups")
      : tr(i18n, "dom.settings.fields.sections.inheritedNonRoot", "Group rules (blank inherits parent)"),
  });
  const parentTraits = resolveParentPipeTraits(doc, pipe.id);
  const traits = resolvePipeTraits(doc, pipe.id);
  for (const trait of SETTINGS_TRAITS) {
    const explicit = hasExplicitTrait(pipe, trait);
    const resolved = traits[trait];
    const inheritedValue = parentTraits
      ? parentTraits[trait]
      : defaultPipeTraits()[trait];
    let display = traitValueLabel(trait, resolved);
    if (!root && !explicit) {
      display = `${fmtInherited(i18n, traitValueLabel(trait, inheritedValue))} · ${display}`;
    } else if (!explicit) {
      display = `${display} (default)`;
    }
    const editable =
      trait === "gap" ||
      trait === "maxLength" ||
      trait === "defaultLength" ||
      trait === "minLength" ||
      trait === "newPaneType";
    rows.push({
      id: `trait:${pipe.id}:${trait}`,
      kind: "field",
      label: traitLabel(i18n, trait),
      value: display,
      action: "settings-trait",
      meta: { pipeId: pipe.id, trait, explicit },
      ...(editable ? { editable: true } : { cycle: true }),
      ...(explicit
        ? {
            buttons: [
              {
                label: "↺",
                action: "settings-trait-reset",
                meta: { pipeId: pipe.id, trait },
              },
            ],
          }
        : {}),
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
    action: "settings-history-undo",
    disabled: !history.canUndo(),
  });
  rows.push({
    id: "history-redo",
    kind: "button",
    label: tr(i18n, "demo.historyPane.redo", "↷ Redo"),
    action: "settings-history-redo",
    disabled: !history.canRedo(),
  });
  if (history.setSyncHidden) {
    rows.push({
      id: "history-sync",
      kind: "checkbox",
      label: tr(i18n, "demo.layers.meta.syncHidden", "Sync _ state"),
      value: history.syncHidden ? "[x]" : "[ ]",
      action: "settings-history-sync",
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
      action: "settings-history-jump",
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
    action: "settings-modifier",
    meta: {},
    cycle: true,
  });
  rows.push({
    id: "keys-filter",
    kind: "field",
    label: tr(i18n, "demo.shortcuts.search.placeholder", "Search actions or keys…"),
    value: state.keyFilter || "(all)",
    action: "settings-key-filter",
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
      action: "settings-shortcut-rebind",
      meta: { id: entry.id },
    });
  }
  if (shortcuts) {
    rows.push({
      id: "keys-reset",
      kind: "button",
      label: tr(i18n, "demo.shortcuts.reset", "Reset all"),
      action: "settings-shortcuts-reset",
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
    action: "settings-import-edit",
    editable: true,
  });
  if (state.importError) {
    rows.push({ id: "import-error", kind: "text", label: state.importError });
  }
  rows.push({
    id: "import-apply",
    kind: "button",
    label: tr(i18n, "demo.importSheet.apply", "Import"),
    action: "settings-import-apply",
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
  switch (state.activeTab) {
    case "tabs":
      return buildTabsRows(doc, pipe, state, activeI18n);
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

export function settingsOverlayMetrics(
  cols: number,
  rows: number,
  doc: LayoutDoc,
  state: SettingsOverlayState,
  providers: SettingsOverlayProviders = {},
  i18n?: I18n,
): SettingsOverlayMetrics {
  const box = modalBox(cols, rows);
  const contentRows = Math.max(1, box.height - 4);
  const list = buildSettingsRows(doc, state, providers, i18n);
  return {
    box,
    contentRows,
    maxScroll: Math.max(0, list.length - contentRows),
    rows: list,
  };
}

function tabLabel(i18n: I18n, tab: (typeof SETTINGS_TABS)[number]): string {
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
): SettingsOverlayMetrics {
  const metrics = settingsOverlayMetrics(cols, rows, doc, state, providers, i18n);
  const { box, contentRows } = metrics;
  const pipe = targetPipeOf(doc, state);
  hitMap.add({
    kind: "overlay",
    rect: { x: 0, y: 0, width: cols, height: rows },
    action: "settings-backdrop",
    meta: { overlay: "settings" },
  });
  grid.fill(box, " ", { fg: theme.fg, bg: theme.overlayBg });
  grid.box(box, { fg: theme.overlayBorder, bg: theme.overlayBg }, "double");

  const title = truncateDisplay(
    ` ${tr(i18n, "dom.settings.ariaLabel", "Layout settings")}: ${pipe ? nodeDisplayTitle(doc, pipe.id) : "—"} `,
    Math.max(0, box.width - 6),
    "…",
  );
  grid.text(box.x + 2, box.y, title, {
    fg: theme.accent,
    bg: theme.overlayBg,
    bold: true,
  });
  const closeRect: TuiRect = { x: box.x + box.width - 4, y: box.y, width: 3, height: 1 };
  grid.text(closeRect.x, closeRect.y, "[×]", {
    fg: theme.danger,
    bg: theme.overlayBg,
    bold: true,
  });
  hitMap.add({
    kind: "overlay",
    rect: closeRect,
    action: "settings-close",
    meta: { overlay: "settings" },
  });

  // Tab bar.
  const tabRow = box.y + 1;
  let tabX = box.x + 2;
  const tabRight = box.x + box.width - 2;
  for (const tab of SETTINGS_TABS) {
    if (tabX >= tabRight) break;
    const active = tab.id === state.activeTab;
    const text = `[${tabLabel(i18n, tab)}]`;
    const shown = truncateDisplay(text, tabRight - tabX, "…");
    if (!shown) break;
    const width = Math.max(1, stringDisplayWidth(shown));
    grid.text(tabX, tabRow, shown, {
      fg: active ? theme.bg : theme.muted,
      bg: active ? theme.accent : theme.overlayBg,
      bold: active,
    }, width);
    hitMap.add({
      kind: "overlay",
      rect: { x: tabX, y: tabRow, width, height: 1 },
      action: "settings-tab",
      meta: { tab: tab.id, overlay: "settings" },
    });
    tabX += width + 1;
  }

  const list = metrics.rows;
  const selectedIndex = list.length > 0
    ? Math.max(0, Math.min(list.length - 1, Math.floor(state.selectedIndex)))
    : 0;
  const scroll = Math.max(0, Math.min(metrics.maxScroll, Math.floor(state.scrollTop)));
  const contentTop = box.y + 2;
  const contentLeft = box.x + 2;
  const contentWidth = Math.max(1, box.width - 4);
  const editingId = state.editingField?.id ?? null;
  const editingBuffer = state.editingField?.buffer ?? "";

  grid.withClip(
    { x: box.x + 1, y: contentTop, width: Math.max(0, box.width - 2), height: contentRows },
    () => {
      for (let line = 0; line < contentRows; line += 1) {
        const rowIndex = scroll + line;
        const row = list[rowIndex];
        if (!row) break;
        const y = contentTop + line;
        const selected = rowIndex === selectedIndex && isSelectableSettingsRow(row);
        if (selected) {
          grid.fill(
            { x: contentLeft, y, width: contentWidth, height: 1 },
            " ",
            { fg: theme.fg, bg: theme.tabActiveBg },
          );
        }
        const baseStyle = {
          fg: row.disabled ? theme.muted : row.kind === "header" ? theme.accent : theme.fg,
          bg: selected ? theme.tabActiveBg : theme.overlayBg,
          ...(row.kind === "header" || selected ? { bold: true } : {}),
        };
        const buttonTexts = (row.buttons ?? []).map((button) => `[${button.label}]`);
        const buttonTotal = buttonTexts.reduce(
          (sum, text) => sum + stringDisplayWidth(text) + (sum > 0 ? 1 : 0),
          0,
        );
        const mainWidth = Math.max(0, contentWidth - (buttonTotal > 0 ? buttonTotal + 1 : 0));
        let mainText = rowBaseText(row, theme, selected);
        if (editingId === row.id) {
          const indent = " ".repeat(row.indent ?? 0);
          mainText = `${indent}${row.label}: [${editingBuffer}▏]`;
        }
        const shownMain = truncateDisplay(mainText, mainWidth, "…");
        grid.text(contentLeft, y, shownMain, baseStyle, mainWidth);

        // Inline action buttons (right-aligned).
        let bx = contentLeft + contentWidth;
        const buttons = row.buttons ?? [];
        for (let index = buttons.length - 1; index >= 0; index -= 1) {
          const button = buttons[index]!;
          const text = `[${button.label}]`;
          const width = Math.max(1, stringDisplayWidth(text));
          bx -= width;
          if (bx < contentLeft + mainWidth) break;
          const style = {
            fg: button.disabled ? theme.muted : theme.accent,
            bg: selected ? theme.tabActiveBg : theme.overlayBg,
            bold: !button.disabled,
          };
          grid.text(bx, y, truncateDisplay(text, width, "…"), style, width);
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
          const rowRect: TuiRect = {
            x: contentLeft,
            y,
            width: Math.max(1, Math.min(contentWidth, mainWidth > 0 ? mainWidth : contentWidth)),
            height: 1,
          };
          if (state.activeTab === "tabs" || !row.buttons || row.buttons.length === 0) {
            if (!row.buttons || row.buttons.length === 0) {
              rowRect.width = contentWidth;
            }
          }
          if (!row.buttons || row.buttons.length === 0) rowRect.width = contentWidth;
          hitMap.add({
            kind: "overlay",
            rect: rowRect,
            action: row.action,
            meta: {
              ...(row.meta ?? {}),
              rowIndex,
              rowId: row.id,
              overlay: "settings",
            },
          });
        }
      }
    },
  );

  const hintRow = box.y + box.height - 2;
  if (hintRow > contentTop + contentRows - 1) {
    const hint = truncateDisplay(
      " Tab/Shift+Tab tabs · ↑↓ select · Enter act · ←→ cycle · F2 edit · Esc close ",
      Math.max(0, box.width - 4),
      "…",
    );
    grid.text(box.x + 2, hintRow, hint, {
      fg: theme.muted,
      bg: theme.overlayBg,
    }, Math.max(0, box.width - 4));
  }
  if (metrics.maxScroll > 0) {
    const trackHeight = contentRows;
    const thumbRow =
      contentTop + Math.round((scroll / metrics.maxScroll) * Math.max(0, trackHeight - 1));
    grid.putChar(box.x + box.width - 1, thumbRow, "█", {
      fg: theme.accent,
      bg: theme.overlayBg,
    });
  }
  void getPane;
  void getStack;
  void resolveInputPriority;
  void nextId;
  return metrics;
}
