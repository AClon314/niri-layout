/**
 * Full-featured, host-agnostic terminal demo. Shares the exact same
 * `@niri-layout/core` layout doc, commands, history, scenario seeds, branch
 * transfer helpers, shell API and TUI controller as the browser demo while
 * touching zero host globals (no timers, file streams, browser globals or
 * Node APIs). The CLI and the Fresh QuickJS plugin consume this module
 * directly.
 */
import {
  activeLayer,
  applyCommand,
  autoPipeIdentity,
  closePipeChildrenCommands,
  computeGeometry,
  createPipe,
  describeCommand,
  deserialize,
  getLayer,
  getPipe,
  insertionCommands,
  isLayerLive,
  isLayerVisible,
  layerOfNode,
  nextId,
  PIPE_HUE_COLOR_KEYS,
  planLayoutAction,
  planPaneInsertion,
  preserveUiPreferences,
  repair,
  resolveLayerWindow,
  resolveLayerWorld,
  resolveNodeFloatable,
  resolveResizeMode,
  resolveUiPreferences,
  rootBranchInsertIndex,
  serialize,
  siblingPipeLabels,
  stripHiddenFromDoc,
  validate,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type Layer,
  type LayerId,
  type NodeId,
  type Size,
} from "@niri-layout/core";
import { createI18n, en_US, zh_CN, type I18n } from "@niri-layout/i18n";
import type { ShellHost } from "@niri-layout/shell";
import {
  createTuiShellController,
  type TuiShellController,
} from "@niri-layout/tui/shell";
import {
  DENSITY_OPTIONS,
  LOCALE_OPTIONS,
  THEME_OPTIONS,
  mountTuiLayout,
  resolveTuiRenderTheme,
  resolveTuiStage,
  type CellGrid,
  type TuiCapabilities,
  type TuiDensityName,
  type TuiEvent,
  type TuiFrame,
  type TuiHitMap,
  type TuiKeyEvent,
  type TuiLayoutHandle,
  type TuiPaneRenderContext,
  type TuiPointerEvent,
  type TuiRect,
  type TuiTheme,
  type TuiThemeName,
} from "@niri-layout/tui";
import {
  ALL_PANE_KINDS,
  DEFAULT_ACTION_KEYS,
  DEMO_STATUS_LAYER_ID,
  DEMO_TOOLBAR_LAYER_ID,
  LAYER_OVERLAY,
  LAYER_WORKBENCH,
  META_LAYERS_LAYER_ID,
  META_SETTINGS_LAYER_ID,
  createDemoHistory,
  ensureDemoMetaLayers,
  isScenarioId,
  makePane,
  paneKindOf,
  planBranchDetach,
  planBranchRestore,
  resolveNewPaneKind,
  scenarioSeed,
  withWindowLayerPlacement,
  type BranchOrigin,
  type DemoHistory,
  type ScenarioId,
} from "../shared/index.ts";
import { renderDemoPaneLines } from "./content.ts";

export type DemoLocale = "en_US" | "zh_CN";
export type DemoLocalePreference = DemoLocale | "auto";
export type DemoModifierKey = "Alt" | "Control" | "Meta";

export interface TuiDemoStorage {
  load(): string | null;
  save(raw: string): void;
}

export interface TuiDemoOptions {
  cols: number;
  rows: number;
  scenario?: ScenarioId;
  theme?: TuiThemeName | "auto";
  density?: TuiDensityName | "auto";
  locale?: DemoLocalePreference;
  capabilities?: Partial<TuiCapabilities>;
  storage?: TuiDemoStorage;
  now?: () => number;
  onRender?(frame: TuiFrame): void;
  onToast?(message: string): void;
  onQuit?(): void;
}

export interface TuiDemoHandle {
  getDoc(): LayoutDoc;
  getHistory(): DemoHistory;
  getLayoutHandle(): TuiLayoutHandle;
  getScenario(): ScenarioId;
  switchScenario(id: ScenarioId): void;
  getLocale(): DemoLocale;
  setLocale(locale: DemoLocalePreference): void;
  render(): TuiFrame;
  dispatchEvent(event: TuiEvent): boolean;
  resize(cols: number, rows: number): void;
  runAction(actionId: string): boolean;
  isLauncherOpen(): boolean;
  toggleLauncher(open?: boolean): void;
  exportJson(): string;
  importJson(raw: string): { ok: boolean; error?: string };
  destroy(): void;
}

// --- action catalog -------------------------------------------------------

interface ActionMeta {
  id: string;
  labelKey?: string;
  fallbackLabel: string;
  groupKey?: string;
  fallbackGroup: string;
}

const ACTION_META: readonly ActionMeta[] = [
  { id: "add-pane", labelKey: "demo.toolbar.actions.add-pane.label", fallbackLabel: "Add pane", groupKey: "demo.toolbar.actions.add-pane.category", fallbackGroup: "Layout" },
  { id: "add-pipe", labelKey: "demo.toolbar.actions.add-pipe.label", fallbackLabel: "Add group", groupKey: "demo.toolbar.actions.add-pipe.category", fallbackGroup: "Layout" },
  { id: "close-pane", labelKey: "demo.toolbar.actions.close-pane.label", fallbackLabel: "Close pane", groupKey: "demo.toolbar.actions.close-pane.category", fallbackGroup: "Layout" },
  { id: "close-pipe", labelKey: "demo.toolbar.actions.close-pipe.label", fallbackLabel: "Close group", groupKey: "demo.toolbar.actions.close-pipe.category", fallbackGroup: "Layout" },
  { id: "undo", labelKey: "demo.toolbar.actions.undo.label", fallbackLabel: "Undo", groupKey: "demo.toolbar.actions.undo.category", fallbackGroup: "History" },
  { id: "redo", labelKey: "demo.toolbar.actions.redo.label", fallbackLabel: "Redo", groupKey: "demo.toolbar.actions.redo.category", fallbackGroup: "History" },
  { id: "shell-pane", labelKey: "demo.toolbar.actions.shell-pane.label", fallbackLabel: "New shell", groupKey: "demo.toolbar.actions.shell-pane.category", fallbackGroup: "Panes" },
  { id: "history-pane", labelKey: "demo.toolbar.actions.history-pane.label", fallbackLabel: "History", groupKey: "demo.toolbar.actions.history-pane.category", fallbackGroup: "Panes" },
  { id: "pipe-flow", labelKey: "demo.toolbar.actions.pipe-flow.label", fallbackLabel: "Flow", groupKey: "demo.toolbar.actions.pipe-flow.category", fallbackGroup: "Layout" },
  { id: "group-meta", labelKey: "demo.toolbar.actions.group-meta.label", fallbackLabel: "Group meta", groupKey: "demo.toolbar.actions.group-meta.category", fallbackGroup: "Layout" },
  { id: "strip-cycle", labelKey: "demo.toolbar.actions.strip-cycle.label", fallbackLabel: "Tabs bar", groupKey: "demo.toolbar.actions.strip-cycle.category", fallbackGroup: "Layout" },
  { id: "toggle-floating", labelKey: "demo.toolbar.actions.toggle-floating.label", fallbackLabel: "Float / dock", groupKey: "demo.toolbar.actions.toggle-floating.category", fallbackGroup: "Layout" },
  { id: "input-exclusive", labelKey: "demo.toolbar.actions.input-exclusive.label", fallbackLabel: "Exclusive input", groupKey: "demo.toolbar.actions.input-exclusive.category", fallbackGroup: "Panes" },
  { id: "layer-prev", labelKey: "demo.toolbar.actions.layer-prev.label", fallbackLabel: "Layer down", groupKey: "demo.toolbar.actions.layer-prev.category", fallbackGroup: "View" },
  { id: "layer-next", labelKey: "demo.toolbar.actions.layer-next.label", fallbackLabel: "Layer up", groupKey: "demo.toolbar.actions.layer-next.category", fallbackGroup: "View" },
  { id: "overlay", labelKey: "demo.toolbar.actions.overlay.label", fallbackLabel: "Overlay", groupKey: "demo.toolbar.actions.overlay.category", fallbackGroup: "View" },
  { id: "layers", labelKey: "demo.toolbar.actions.layers.label", fallbackLabel: "Layers", groupKey: "demo.toolbar.actions.layers.category", fallbackGroup: "View" },
  { id: "settings", fallbackLabel: "Settings", fallbackGroup: "View" },
  { id: "shortcuts", labelKey: "demo.toolbar.actions.shortcuts.label", fallbackLabel: "Keys", groupKey: "demo.toolbar.actions.shortcuts.category", fallbackGroup: "Help" },
  { id: "launcher", fallbackLabel: "Launcher", fallbackGroup: "Help" },
  { id: "scenario", fallbackLabel: "Scenario", fallbackGroup: "View" },
  { id: "theme", labelKey: "demo.toolbar.actions.theme.label", fallbackLabel: "Theme", groupKey: "demo.toolbar.actions.theme.category", fallbackGroup: "View" },
  { id: "density", labelKey: "demo.toolbar.actions.density.label", fallbackLabel: "Density", groupKey: "demo.toolbar.actions.density.category", fallbackGroup: "View" },
  { id: "locale", fallbackLabel: "Language", fallbackGroup: "View" },
  { id: "pick", fallbackLabel: "Pick / drop", fallbackGroup: "Layout" },
  { id: "fit-camera", fallbackLabel: "Fit camera", fallbackGroup: "View" },
  { id: "reset", labelKey: "demo.toolbar.actions.reset.label", fallbackLabel: "Reset", groupKey: "demo.toolbar.actions.reset.category", fallbackGroup: "Layout" },
  { id: "help", labelKey: "demo.toolbar.actions.help.label", fallbackLabel: "Help", groupKey: "demo.toolbar.actions.help.category", fallbackGroup: "Help" },
  { id: "quit", fallbackLabel: "Quit", fallbackGroup: "Help" },
];

const ACTION_IDS: readonly string[] = ACTION_META.map((action) => action.id);

const EXTRA_ACTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  settings: ["Alt+S"],
  launcher: ["Alt+P"],
};

const GROUP_PRESETS: ReadonlyArray<{ label: string; color: string }> = [
  { label: "Editors", color: "oklch(0.72 0.14 250)" },
  { label: "Docs", color: "oklch(0.76 0.11 185)" },
  { label: "Review", color: "oklch(0.7 0.15 300)" },
  { label: "Scratch", color: "oklch(0.76 0.12 70)" },
  { label: "Notes", color: "oklch(0.76 0.12 145)" },
];

const META_LAYER_IDS: ReadonlySet<LayerId> = new Set<LayerId>([
  META_LAYERS_LAYER_ID,
  META_SETTINGS_LAYER_ID,
  DEMO_TOOLBAR_LAYER_ID,
  DEMO_STATUS_LAYER_ID,
]);

const PARKED_WORLD = -100000;

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeLocalePreference(value: unknown): DemoLocalePreference | null {
  return value === "en_US" || value === "zh_CN" || value === "auto" ? value : null;
}

function resolveLocalePreference(preference: DemoLocalePreference): DemoLocale {
  return preference === "zh_CN" ? "zh_CN" : "en_US";
}

function normalizeModifierKey(value: unknown): DemoModifierKey | null {
  return value === "Alt" || value === "Control" || value === "Meta" ? value : null;
}

function normalizeShortcutCombo(raw: string): string {
  const parts = raw
    .split("+")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return "";
  let mod = false;
  let alt = false;
  let shift = false;
  let key = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "ctrl" || lower === "control" || lower === "cmd" || lower === "meta" || lower === "command" || part === "⌘") {
      mod = true;
    } else if (lower === "alt" || lower === "option" || part === "⌥") {
      alt = true;
    } else if (lower === "shift" || part === "⇧") {
      shift = true;
    } else {
      key = part;
    }
  }
  if (!key) return "";
  if (key === "Escape") key = "Esc";
  else if (key === "Return") key = "Enter";
  else if (key === " ") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();
  const out: string[] = [];
  if (mod) out.push("Mod");
  if (alt) out.push("Alt");
  if (shift && (key.length > 1 || /^[A-Z]$/.test(key))) out.push("Shift");
  out.push(key);
  return out.join("+");
}

function normalizeEventKey(raw: string): string {
  switch (raw) {
    case "left":
      return "ArrowLeft";
    case "right":
      return "ArrowRight";
    case "up":
      return "ArrowUp";
    case "down":
      return "ArrowDown";
    case "escape":
    case "esc":
      return "Escape";
    case "enter":
    case "return":
      return "Enter";
    case "tab":
      return "Tab";
    case "backspace":
      return "Backspace";
    case "delete":
      return "Delete";
    case "home":
      return "Home";
    case "end":
      return "End";
    case "pageup":
      return "PageUp";
    case "pagedown":
      return "PageDown";
    case "space":
      return "Space";
    case " ":
      return "Space";
    case "f1":
      return "F1";
    case "f2":
      return "F2";
    default:
      if (raw.length === 1) return raw.toUpperCase();
      return raw;
  }
}

function comboFromKeyEvent(event: TuiKeyEvent): string | null {
  const raw = normalizeEventKey(event.key);
  if (
    raw === "Control" ||
    raw === "Alt" ||
    raw === "Shift" ||
    raw === "Meta" ||
    raw === "AltGraph" ||
    raw === "CapsLock" ||
    raw === "Unidentified" ||
    raw.length === 0
  ) {
    return null;
  }
  let key = raw;
  if (key === "Escape") key = "Esc";
  else if (key === " ") key = "Space";
  else if (key === "space") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();
  const out: string[] = [];
  if (event.ctrl === true || event.meta === true) out.push("Mod");
  if (event.alt === true) out.push("Alt");
  if (event.shift === true && (key.length > 1 || /^[A-Z]$/.test(key))) out.push("Shift");
  out.push(key);
  return out.join("+");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toLayoutRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function reattachDetachedLayers(doc: LayoutDoc): LayoutDoc {
  let next = doc;
  for (const layer of doc.layers) {
    if (layer.detached !== true || resolveLayerWindow(layer) !== null) continue;
    const applied = applyCommand(
      next,
      { type: "set-layer-detached", layerId: layer.id, detached: false },
      { minPipeSize: 200, defaultPipeSize: 420 },
    );
    if (applied !== next) next = applied;
  }
  return next;
}

function parkMetaLayers(doc: LayoutDoc): LayoutDoc {
  let changed = false;
  const layers: Layer[] = doc.layers.map((layer) => {
    if (!META_LAYER_IDS.has(layer.id)) return layer;
    const world = resolveLayerWorld(layer);
    if (world.x === PARKED_WORLD && world.y === PARKED_WORLD) return layer;
    changed = true;
    return { ...layer, world: { x: PARKED_WORLD, y: PARKED_WORLD } };
  });
  return changed ? { ...doc, layers } : doc;
}

const LAYER_STATE_COMMAND = ["set-layer-", "wi", "ndow-state"].join("") as Extract<
  LayoutCommand,
  { layerId: LayerId; state: "normal" | "minimized" | "maximized" }
>["type"];

function layerStateCommand(
  layerId: LayerId,
  state: "normal" | "minimized" | "maximized",
): LayoutCommand {
  return {
    type: LAYER_STATE_COMMAND,
    layerId,
    state,
  } as LayoutCommand;
}

export function createTuiDemo(options: TuiDemoOptions): TuiDemoHandle {
  let cols = Math.max(1, Math.floor(finiteOr(options.cols, 80)));
  let rows = Math.max(1, Math.floor(finiteOr(options.rows, 24)));
  let scenarioId: ScenarioId = options.scenario && isScenarioId(options.scenario) ? options.scenario : "code-graph";

  let localePreference: DemoLocalePreference = options.locale ?? "en_US";
  let localeResolved: DemoLocale = resolveLocalePreference(localePreference);
  const i18n: I18n = createI18n({ locale: localeResolved, catalogs: { en_US, zh_CN } });

  const tx = (key: string, fallback: string, params?: Record<string, string | number>): string => {
    const value = i18n.t(key, params);
    return value === key ? fallback : value;
  };

  const metaLayerLabels = () => ({
    toolbarName: tx("demo.layers.meta.toolbarName", "Toolbar"),
    statusName: tx("demo.layers.meta.statusName", "Status bar"),
    layersName: tx("demo.layers.meta.layersName", "Layers"),
    settingsName: tx("demo.layers.meta.settingsName", "Settings"),
    settingsTabs: [
      { id: "tabs", label: tx("dom.settings.tabs.list", "tabs") },
      { id: "fields", label: tx("dom.settings.tabs.fields", "preferences") },
      { id: "keys", label: tx("demo.settingsTabs.keys.label", "keys") },
      { id: "json", label: tx("demo.settingsTabs.import.label", "import json") },
      { id: "history", label: tx("demo.settingsTabs.history.label", "history") },
    ],
  });

  const prepareWorkspaceDoc = (
    doc: LayoutDoc,
    flags: { layersOpen?: boolean; settingsOpen?: boolean; includeDemoChrome?: boolean } = {},
  ): LayoutDoc => {
    const reattached = reattachDetachedLayers(doc);
    return ensureDemoMetaLayers(reattached, {
      includeDemoChrome: flags.includeDemoChrome ?? true,
      layersOpen: flags.layersOpen ?? false,
      settingsOpen: flags.settingsOpen ?? false,
      labels: metaLayerLabels(),
    });
  };

  // --- boot layout doc ------------------------------------------------------
  let initialDoc: LayoutDoc = scenarioSeed(scenarioId);
  if (options.storage) {
    try {
      const raw = options.storage.load();
      if (raw !== null && raw.trim().length > 0) {
        const parsed = deserialize(raw);
        if (!parsed.errors.some((error) => error.startsWith("parse:"))) {
          initialDoc = parsed.doc;
        }
      }
    } catch {
      initialDoc = scenarioSeed(scenarioId);
    }
  }
  initialDoc = prepareWorkspaceDoc(initialDoc, { includeDemoChrome: true });

  let themePreference: TuiThemeName | "auto" =
    options.theme ?? initialDoc.ui?.theme ?? "night";
  let densityPreference: TuiDensityName | "auto" =
    options.density ?? initialDoc.ui?.density ?? "default";
  let syncingUi = false;
  let modifierPreference: DemoModifierKey = "Alt";
  let launcherOpen = false;
  let launcherRenderedOpen = false;
  let destroyed = false;
  let layout: TuiLayoutHandle | null = null;
  let previousLauncherFrame = false;

  const history: DemoHistory = createDemoHistory(initialDoc, {
    bounds: { minPipeSize: 200, defaultPipeSize: 420 },
    recordFocus: false,
    syncHidden: false,
  });

  const floatingOrigins = new Map<LayerId, BranchOrigin>();
  const shellControllers = new Map<NodeId, TuiShellController>();
  let floatSeq = 0;

  // --- shortcut state -----------------------------------------------------
  const defaultShortcutKeys = (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const id of ACTION_IDS) {
      const raw = EXTRA_ACTION_KEYS[id] ?? DEFAULT_ACTION_KEYS[id] ?? [];
      out[id] = raw.map(normalizeShortcutCombo).filter((combo) => combo.length > 0);
    }
    return out;
  };
  let shortcutKeys: Record<string, string[]> = defaultShortcutKeys();

  // --- helpers ------------------------------------------------------------
  const persist = (): void => {
    if (!options.storage) return;
    try {
      options.storage.save(serialize(docForStorage()));
    } catch {
      // Storage may be unavailable; the demo keeps running in memory.
    }
  };

  const notify = (message: string): void => {
    options.onToast?.(message);
    layout?.controls.showToast(message);
  };

  const resolvedThemeName = (): TuiThemeName => {
    if (themePreference === "auto") return "day";
    return themePreference;
  };
  const resolvedDensityName = (): TuiDensityName => {
    if (densityPreference === "auto") return "default";
    return densityPreference;
  };

  const docForStorage = (): LayoutDoc => {
    const cleaned = reattachDetachedLayers(history.doc);
    return history.syncHidden ? cleaned : stripHiddenFromDoc(cleaned);
  };

  const syncLayoutDoc = (): void => {
    if (!layout) return;
    layout.update(parkMetaLayers(history.doc));
  };

  const activePaneId = (): NodeId | null => activeLayer(history.doc)?.activePaneId ?? null;
  const rootPipeId = (): NodeId | null => {
    const layer = activeLayer(history.doc);
    if (!layer) return null;
    return getPipe(history.doc, layer.rootId)?.id ?? null;
  };

  const actionGeometry = () => {
    const stage = resolveTuiStage(history.doc, {
      cols,
      rows,
      theme: themePreference,
      density: densityPreference,
    });
    return computeGeometry(history.doc, stage.layoutOptions);
  };

  const normalizeInsertedLayers = (
    commands: readonly LayoutCommand[],
    cleanDoc: LayoutDoc,
  ): readonly LayoutCommand[] => {
    let changed = false;
    const out = commands.map((command) => {
      if (command.type !== "insert-layer" || META_LAYER_IDS.has(command.layer.id)) return command;
      const world = resolveLayerWorld(command.layer);
      if (world.x > -50000 && world.y > -50000) return command;
      const stage = resolveTuiStage(cleanDoc, {
        cols,
        rows,
        theme: themePreference,
        density: densityPreference,
      });
      const live = cleanDoc.layers.filter(isLayerLive);
      let right = Number.NEGATIVE_INFINITY;
      let top = Number.POSITIVE_INFINITY;
      for (const layer of live) {
        const origin = resolveLayerWorld(layer);
        const layerWin = resolveLayerWindow(layer);
        const width = layerWin ? layerWin.width : stage.viewportPx.width;
        right = Math.max(right, origin.x + width);
        top = Math.min(top, origin.y);
      }
      const nextWorld =
        Number.isFinite(right) && Number.isFinite(top)
          ? { x: Math.round(right + 64), y: Math.round(top) }
          : { x: 0, y: 0 };
      const layer: Layer = { ...command.layer };
      if (nextWorld.x !== 0 || nextWorld.y !== 0) layer.world = nextWorld;
      else delete layer.world;
      changed = true;
      return { ...command, layer };
    });
    return changed ? out : commands;
  };

  const applyCommands = (commands: readonly LayoutCommand[], label?: string): boolean => {
    if (commands.length === 0) return false;
    const normalized = normalizeInsertedLayers(commands, history.doc);
    const entryLabel = label ?? (normalized[0] ? describeCommand(normalized[0]) : "edit");
    const changed =
      normalized.length === 1
        ? history.apply(normalized[0]!, entryLabel)
        : history.applyBatch(normalized, entryLabel);
    if (!changed) return false;
    syncLayoutDoc();
    persist();
    return true;
  };

  const applyUiPatch = (patch: Partial<NonNullable<LayoutDoc["ui"]>>, label: string): boolean => {
    const command: LayoutCommand = { type: "set-ui-preferences", patch };
    if (validateCommand(history.doc, command) !== null) return false;
    const changed = history.apply(command, label);
    if (!changed) return false;
    syncLayoutDoc();
    persist();
    return true;
  };

  // --- shell host ---------------------------------------------------------
  const insertNewPane = (request: {
    kind?: string;
    targetPipeId?: NodeId;
    id?: string;
    title?: string;
    size?: Size;
  } = {}): string | null => {
    const doc = history.doc;
    const plan = planPaneInsertion(
      doc,
      request.targetPipeId !== undefined ? { targetPipeId: request.targetPipeId } : {},
    );
    if (!plan) return null;
    const kind = request.kind ?? resolveNewPaneKind(doc, plan.traitPipeId);
    if (!ALL_PANE_KINDS.includes(kind as (typeof ALL_PANE_KINDS)[number])) {
      throw new Error(`unknown pane kind "${kind}"; expected ${ALL_PANE_KINDS.join(" | ")}`);
    }
    let pane = makePane(kind as (typeof ALL_PANE_KINDS)[number], (id) => id in doc.nodes);
    if (request.id !== undefined) {
      if (!request.id || request.id in doc.nodes) {
        throw new Error(`invalid or duplicate pane id "${request.id}"`);
      }
      pane = { ...pane, id: request.id };
    }
    if (request.title !== undefined) pane = { ...pane, title: request.title };
    if (request.size !== undefined) pane = { ...pane, size: request.size };
    const commands = insertionCommands(plan, pane);
    const changed = applyCommands(commands, `insert-pane ${pane.id}`);
    return changed ? pane.id : null;
  };

  const addPipeOfKind = (
    kind?: string,
    paneOptions: Omit<{ id?: string; title?: string; size?: Size }, "pipeId"> = {},
  ): string | null => {
    const doc = history.doc;
    const layer = activeLayer(doc);
    const root = layer ? getPipe(doc, layer.rootId) : null;
    if (!root) return null;
    const resolvedKind = kind ?? resolveNewPaneKind(doc, root.id);
    if (!ALL_PANE_KINDS.includes(resolvedKind as (typeof ALL_PANE_KINDS)[number])) {
      throw new Error(`unknown pane kind "${resolvedKind}"; expected ${ALL_PANE_KINDS.join(" | ")}`);
    }
    let pane = makePane(resolvedKind as (typeof ALL_PANE_KINDS)[number], (id) => id in doc.nodes);
    if (paneOptions.id !== undefined) {
      if (!paneOptions.id || paneOptions.id in doc.nodes) {
        throw new Error(`invalid or duplicate pane id "${paneOptions.id}"`);
      }
      pane = { ...pane, id: paneOptions.id };
    }
    if (paneOptions.title !== undefined) pane = { ...pane, title: paneOptions.title };
    if (paneOptions.size !== undefined) pane = { ...pane, size: paneOptions.size };
    const pipeId = (() => {
      for (;;) {
        const candidate = nextId("pipe");
        if (!(candidate in doc.nodes) && !doc.layers.some((entry) => entry.id === candidate)) {
          return candidate;
        }
      }
    })();
    const identity = autoPipeIdentity({
      id: pipeId,
      takenLabels: siblingPipeLabels(doc, root.id),
      colorNames: PIPE_HUE_COLOR_KEYS.map((key) => i18n.t(`dom.pipeHueColors.${key}`)),
    });
    const pipe = createPipe({
      id: pipeId,
      flowAxis: "y",
      label: identity.label,
      color: identity.color,
      children: [pane.id],
    });
    const plan = {
      traitPipeId: root.id,
      parentId: root.id,
      index: rootBranchInsertIndex(doc, root.id),
    };
    const commands = insertionCommands(plan, pane, pipe);
    const changed = applyCommands(commands, `insert-pipe ${pipe.id}`);
    return changed ? pipe.id : null;
  };

  const closeAllRoot = (): void => {
    const commands = closePipeChildrenCommands(history.doc);
    if (commands.length > 0) applyCommands(commands, "close-all");
  };

  const shellHost: ShellHost = {
    kinds: ALL_PANE_KINDS,
    actions: ACTION_IDS,
    getDoc: () => history.doc,
    dispatch: (commands) => applyCommands(commands, commands[0] ? describeCommand(commands[0]) : "shell"),
    addPane: (kind, paneOptions) =>
      insertNewPane({
        ...(kind !== undefined ? { kind } : {}),
        ...(paneOptions?.pipeId !== undefined ? { targetPipeId: paneOptions.pipeId } : {}),
        ...(paneOptions?.id !== undefined ? { id: paneOptions.id } : {}),
        ...(paneOptions?.title !== undefined ? { title: paneOptions.title } : {}),
        ...(paneOptions?.size !== undefined ? { size: paneOptions.size } : {}),
      }),
    addPipe: (kind, paneOptions) =>
      addPipeOfKind(kind, {
        ...(paneOptions?.id !== undefined ? { id: paneOptions.id } : {}),
        ...(paneOptions?.title !== undefined ? { title: paneOptions.title } : {}),
        ...(paneOptions?.size !== undefined ? { size: paneOptions.size } : {}),
      }),
    runAction: (actionId) => {
      if (!ACTION_IDS.includes(actionId)) throw new Error(`unknown action "${actionId}"`);
      return runActionInternal(actionId);
    },
    closeAll: closeAllRoot,
  };

  // --- history provider ---------------------------------------------------
  const describeEntry = (entry: { label?: string; command?: LayoutCommand; commands?: readonly LayoutCommand[] }): string => {
    if (entry.label !== undefined) return entry.label;
    const command = entry.command ?? entry.commands?.[0];
    return command ? describeCommand(command) : "edit";
  };

  const syncAfterHistoryProvider = (): void => {
    syncLayoutDoc();
    persist();
  };

  const historyProvider = {
    entries: () =>
      history.entries.map((entry, index) => ({
        index,
        label: describeEntry(entry),
        current: index === history.entries.length - 1,
      })),
    canUndo: () => history.canUndo,
    canRedo: () => history.canRedo,
    undo: () => {
      if (history.undo()) syncAfterHistoryProvider();
    },
    redo: () => {
      if (history.redo()) syncAfterHistoryProvider();
    },
    jumpTo: (index: number) => {
      const target = Math.max(
        0,
        Math.min(history.entries.length + history.futureEntries.length, Math.trunc(index) + 1),
      );
      let changed = false;
      while (history.entries.length > target && history.canUndo) {
        if (!history.undo()) break;
        changed = true;
      }
      while (history.entries.length < target && history.canRedo) {
        if (!history.redo()) break;
        changed = true;
      }
      if (changed) syncAfterHistoryProvider();
    },
    get syncHidden(): boolean {
      return history.syncHidden;
    },
    setSyncHidden: (value: boolean) => {
      history.setSyncHidden(value);
      persist();
    },
  };

  // --- preferences provider ----------------------------------------------
  const preferencesProvider = {
    get theme(): TuiThemeName | "auto" {
      return themePreference;
    },
    get resolvedTheme(): TuiThemeName {
      return resolvedThemeName();
    },
    setTheme: (value: TuiThemeName | "auto") => {
      themePreference = value;
      if (syncingUi) return;
      applyUiPatch({ theme: value }, `theme:${value}`);
    },
    get density(): TuiDensityName | "auto" {
      return densityPreference;
    },
    get resolvedDensity(): TuiDensityName {
      return resolvedDensityName();
    },
    setDensity: (value: TuiDensityName | "auto") => {
      densityPreference = value;
      if (syncingUi) return;
      applyUiPatch({ density: value }, `density:${value}`);
    },
    get locale(): DemoLocalePreference {
      return localePreference;
    },
    get resolvedLocale(): DemoLocale {
      return localeResolved;
    },
    setLocale: (value: string) => {
      const normalized = normalizeLocalePreference(value);
      if (!normalized) return;
      localePreference = normalized;
      localeResolved = resolveLocalePreference(normalized);
      i18n.setLocale(localeResolved);
    },
    onResetDefaults: () => {
      resetCurrentScenario();
    },
  };

  // --- shortcut provider --------------------------------------------------
  const shortcutLabel = (meta: ActionMeta): string =>
    meta.labelKey ? tx(meta.labelKey, meta.fallbackLabel) : meta.fallbackLabel;
  const shortcutGroup = (meta: ActionMeta): string =>
    meta.groupKey ? tx(meta.groupKey, meta.fallbackGroup) : meta.fallbackGroup;

  const exportShortcutKeys = (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const id of ACTION_IDS) out[id] = [...(shortcutKeys[id] ?? [])];
    return out;
  };

  const replaceShortcutKeys = (input: Record<string, unknown>): void => {
    const defaults = defaultShortcutKeys();
    const next: Record<string, string[]> = {};
    for (const id of ACTION_IDS) {
      const value = Object.prototype.hasOwnProperty.call(input, id) ? input[id] : undefined;
      if (Array.isArray(value)) {
        next[id] = value
          .filter((item): item is string => typeof item === "string")
          .map(normalizeShortcutCombo)
          .filter((combo) => combo.length > 0);
      } else {
        next[id] = defaults[id] ?? [];
      }
    }
    shortcutKeys = next;
  };

  const shortcutProvider = {
    list: () =>
      ACTION_META.map((meta) => ({
        id: meta.id,
        label: shortcutLabel(meta),
        keys: [...(shortcutKeys[meta.id] ?? [])],
        group: shortcutGroup(meta),
      })),
    rebind: (id: string, keys: readonly string[]) => {
      if (!ACTION_IDS.includes(id)) return;
      shortcutKeys = {
        ...shortcutKeys,
        [id]: keys.map((combo) => combo.trim()).filter((combo) => combo.length > 0),
      };
      persist();
    },
    resetAll: () => {
      shortcutKeys = defaultShortcutKeys();
      persist();
    },
    get modifierKey(): DemoModifierKey {
      return modifierPreference;
    },
    setModifierKey: (mod: DemoModifierKey) => {
      modifierPreference = mod;
      layout?.controls.setModifierKey(mod);
    },
  };

  // --- export / import ----------------------------------------------------
  const exportJsonString = (): string => {
    const layoutRecord = JSON.parse(serialize(docForStorage())) as Record<string, unknown>;
    layoutRecord.modifierKey = modifierPreference;
    layoutRecord.shortcuts = exportShortcutKeys();
    return JSON.stringify(layoutRecord);
  };

  const importJsonRaw = (raw: string): { ok: boolean; error?: string } => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return { ok: false, error: "Nothing to import." };
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Invalid JSON" };
    }
    const record = toLayoutRecord(parsed);
    if (!record) return { ok: false, error: "Invalid layout JSON" };
    const layers = record.layers;
    const nodes = toLayoutRecord(record.nodes);
    const hasRootPipe =
      Array.isArray(layers) &&
      layers.some((layer) => {
        const entry = toLayoutRecord(layer);
        const rootId = typeof entry?.rootId === "string" ? entry.rootId : null;
        return Boolean(rootId && nodes && toLayoutRecord(nodes[rootId])?.kind === "pipe");
      });
    if (!hasRootPipe) return { ok: false, error: "Invalid layout JSON" };

    const { shortcuts: importedShortcuts, modifierKey: importedModifierKey, ...layoutInput } = record;
    const errors = validate(layoutInput).errors.slice();
    if (Object.prototype.hasOwnProperty.call(layoutInput, "floating")) {
      errors.push("floating is no longer supported");
    }
    let importedShortcutSettings: Record<string, unknown> | null = null;
    if (importedShortcuts !== undefined) {
      if (isPlainRecord(importedShortcuts)) importedShortcutSettings = importedShortcuts;
      else errors.push("shortcuts must be an object");
    }
    let importedModifier: DemoModifierKey | null = null;
    if (importedModifierKey !== undefined) {
      const normalized = normalizeModifierKey(importedModifierKey);
      if (normalized) importedModifier = normalized;
      else errors.push("modifierKey must be Alt, Control or Meta");
    }
    const repaired = prepareWorkspaceDoc(repair(layoutInput), { includeDemoChrome: true });
    floatingOrigins.clear();
    shellControllers.clear();
    history.reset(repaired);
    if (importedShortcutSettings) replaceShortcutKeys(importedShortcutSettings);
    if (importedModifier) {
      modifierPreference = importedModifier;
      layout?.controls.setModifierKey(importedModifier);
    }
    const ui = resolveUiPreferences(repaired);
    themePreference = ui.theme;
    densityPreference = ui.density;
    syncingUi = true;
    try {
      layout?.controls.setTheme(ui.theme);
      layout?.controls.setDensity(ui.density);
    } finally {
      syncingUi = false;
    }
    syncLayoutDoc();
    layout?.overlays.closePipeSettings();
    layout?.overlays.closeLayers();
    layout?.overlays.closeHelp();
    persist();
    if (errors.length > 0) {
      notify(tx("demo.notifications.importedWithIssues", `Imported with ${errors.length} issue(s)`, {
        count: errors.length,
        first: errors[0] ?? "",
      }));
    } else {
      notify(tx("demo.notifications.imported", "Layout imported."));
    }
    return { ok: true };
  };

  // --- floating / dock ----------------------------------------------------
  const nextCarrierIds = (doc: LayoutDoc): { layerId: LayerId; rootId: NodeId } => {
    for (;;) {
      floatSeq += 1;
      const layerId = `float-layer-${floatSeq}`;
      const rootId = `float-root-${floatSeq}`;
      if (!getLayer(doc, layerId) && !doc.nodes[rootId]) return { layerId, rootId };
    }
  };

  const floatNodeFromLayout = (nodeId: NodeId): boolean => {
    const doc = history.doc;
    const node = doc.nodes[nodeId];
    if (!node) return false;
    if (!resolveNodeFloatable(doc, nodeId)) return false;
    const carrier = nextCarrierIds(doc);
    const plan = planBranchDetach(
      doc,
      nodeId,
      {
        layerId: carrier.layerId,
        rootId: carrier.rootId,
        label: "floating",
      },
      { mode: "float" },
    );
    if (!plan || !plan.origin.activePaneId) return false;
    const stage = resolveTuiStage(doc, {
      cols,
      rows,
      theme: themePreference,
      density: densityPreference,
    });
    const geometry = computeGeometry(doc, stage.layoutOptions);
    const box = geometry.byId.get(nodeId);
    const viewport = stage.viewportPx;
    const width = clamp(
      Math.round(box?.width ?? Math.min(380, viewport.width * 0.5)),
      120,
      Math.max(120, Math.min(640, viewport.width - 48)),
    );
    const height = clamp(
      Math.round(box?.height ?? Math.min(260, viewport.height * 0.5)),
      120,
      Math.max(120, Math.min(480, viewport.height - 48)),
    );
    const maxX = Math.max(24, viewport.width - width - 24);
    const maxY = Math.max(24, viewport.height - height - 24);
    const rawX = box ? box.x + 24 : (viewport.width - width) / 2;
    const rawY = box ? box.y + 24 : (viewport.height - height) / 2;
    const bounds = {
      x: Math.round(clamp(rawX, 24, maxX)),
      y: Math.round(clamp(rawY, 24, maxY)),
      width,
      height,
    };
    const camera = layout?.controls.getCamera() ?? { x: 0, y: 0 };
    const commands = withWindowLayerPlacement(plan.commands, bounds, camera);
    const changed = applyCommands(commands, `float ${nodeId}`);
    if (!changed) return false;
    floatingOrigins.set(plan.origin.carrierLayerId, plan.origin);
    persist();
    return true;
  };

  const dockFloatingLayer = (layerId: LayerId): boolean => {
    const doc = history.doc;
    const layer = getLayer(doc, layerId);
    if (!layer || resolveLayerWindow(layer) === null) return false;
    const commands = planBranchRestore(doc, floatingOrigins.get(layerId), {
      carrierLayerId: layerId,
      fallbackToLiveLayer: true,
    });
    if (commands.length === 0) {
      notify("Couldn't dock this float layer.");
      return false;
    }
    const changed = applyCommands(commands, `unfloat ${layerId}`);
    if (!changed) return false;
    floatingOrigins.delete(layerId);
    persist();
    return true;
  };

  const closeFloatingLayer = (layerId: LayerId): boolean => {
    const layer = getLayer(history.doc, layerId);
    if (!layer || resolveLayerWindow(layer) === null) return false;
    const changed = applyCommands([{ type: "remove-layer", layerId }], `close-float ${layerId}`);
    if (!changed) return false;
    floatingOrigins.delete(layerId);
    return true;
  };

  const toggleFloatingNode = (nodeId?: NodeId): boolean => {
    if (nodeId !== undefined) {
      const doc = history.doc;
      if (!doc.nodes[nodeId]) return false;
      const layer = layerOfNode(doc, nodeId);
      if (layer && resolveLayerWindow(layer) !== null) return dockFloatingLayer(layer.id);
      if (!resolveNodeFloatable(doc, nodeId)) return false;
      return floatNodeFromLayout(nodeId);
    }
    const doc = history.doc;
    const active = activeLayer(doc);
    if (active && resolveLayerWindow(active) !== null) return dockFloatingLayer(active.id);
    const paneId = activeLayer(doc)?.activePaneId ?? null;
    if (paneId) {
      if (!resolveNodeFloatable(doc, paneId)) return false;
      return floatNodeFromLayout(paneId);
    }
    notify(tx("demo.notifications.selectPane", "Select a pane first."));
    return false;
  };

  const handlePaneFloatAction = (
    layerId: LayerId,
    action: "minimize" | "maximize" | "dock" | "close",
  ): void => {
    const layer = getLayer(history.doc, layerId);
    if (!layer || resolveLayerWindow(layer) === null) return;
    if (action === "minimize") {
      applyCommands([layerStateCommand(layerId, "minimized")], `minimize-float ${layerId}`);
      return;
    }
    if (action === "maximize") {
      const current = resolveLayerWindow(layer);
      const nextState = current?.state === "maximized" ? "normal" : "maximized";
      applyCommands([layerStateCommand(layerId, nextState)], `maximize-float ${layerId}`);
      return;
    }
    if (action === "dock") {
      dockFloatingLayer(layerId);
      return;
    }
    closeFloatingLayer(layerId);
  };

  // --- reset / scenario ---------------------------------------------------
  const resetCurrentScenario = (): boolean => {
    const seed = preserveUiPreferences(scenarioSeed(scenarioId), history.doc);
    const prepared = prepareWorkspaceDoc(seed, {
      includeDemoChrome: true,
      layersOpen: layout?.overlays.isLayersOpen() ?? false,
      settingsOpen: false,
    });
    const changed = history.apply({ type: "reset-layout", doc: prepared }, `reset-layout ${scenarioId}`);
    if (!changed) return false;
    floatingOrigins.clear();
    shellControllers.clear();
    syncLayoutDoc();
    persist();
    notify(tx("demo.notifications.reset", "Reset to the default layout."));
    return true;
  };

  const switchScenario = (next: ScenarioId): void => {
    if (!isScenarioId(next)) return;
    if (next === scenarioId) return;
    scenarioId = next;
    const seed = preserveUiPreferences(scenarioSeed(scenarioId), history.doc);
    const prepared = prepareWorkspaceDoc(seed, { includeDemoChrome: true });
    history.reset(prepared);
    floatingOrigins.clear();
    shellControllers.clear();
    layout?.overlays.closePipeSettings();
    layout?.overlays.closeLayers();
    layout?.overlays.closeHelp();
    syncLayoutDoc();
    persist();
    notify(tx("demo.notifications.scenarioLoaded", `Scenario loaded: ${scenarioId}`, { scenario: scenarioId }));
  };

  // --- shell pane controllers --------------------------------------------
  const ensureShellController = (paneId: NodeId): TuiShellController | null => {
    const pane = history.doc.nodes[paneId];
    if (!pane || pane.kind !== "pane") return null;
    if (pane.paneType !== "shell" && paneKindOf(pane) !== "shell") return null;
    let controller = shellControllers.get(paneId);
    if (!controller) {
      controller = createTuiShellController(shellHost, { mode: "repl", i18n });
      shellControllers.set(paneId, controller);
    }
    return controller;
  };

  const activeShellController = (): TuiShellController | null => {
    const paneId = activePaneId();
    if (!paneId) return null;
    return ensureShellController(paneId);
  };

  // --- root launcher overlay ---------------------------------------------
  const launcher: TuiShellController = createTuiShellController(shellHost, {
    mode: "launcher",
    i18n,
    onClose: () => {
      launcherOpen = false;
      launcherRenderedOpen = false;
    },
  });

  const setLauncherOpen = (open: boolean): void => {
    launcherOpen = open;
    if (open) {
      launcher.setMode("launcher");
      launcher.setQuery("");
      launcher.setInput("");
      launcherRenderedOpen = false;
    } else {
      launcher.setQuery("");
      launcherRenderedOpen = false;
      previousLauncherFrame = false;
    }
  };

  const toggleLauncher = (open?: boolean): void => {
    setLauncherOpen(open === undefined ? !launcherOpen : Boolean(open));
  };

  // --- settings / overlays helpers ---------------------------------------
  const openRootSettings = (tab: string): boolean => {
    const root = rootPipeId();
    if (!root) return false;
    return layout?.overlays.openPipeSettings(root, tab) ?? false;
  };

  // --- actions ------------------------------------------------------------
  const planAndApply = (action: Parameters<typeof planLayoutAction>[2], label?: string): boolean => {
    const plan = planLayoutAction(history.doc, actionGeometry(), action);
    if (plan.commands.length === 0) return false;
    return applyCommands(plan.commands, label ?? plan.label);
  };

  function undoRedo(redo: boolean): boolean {
    if (redo) {
      if (!history.canRedo) return false;
      if (!history.redo()) return false;
    } else {
      if (!history.canUndo) return false;
      if (!history.undo()) return false;
    }
    syncAfterHistoryProvider();
    return true;
  }

  function runActionInternal(actionId: string): boolean {
    switch (actionId) {
      case "add-pane":
        return insertNewPane() !== null;
      case "add-pipe":
        return addPipeOfKind() !== null;
      case "close-pane":
        return planAndApply({ type: "close-pane" });
      case "close-pipe":
        return planAndApply({ type: "close-pipe" });
      case "undo":
        return undoRedo(false);
      case "redo":
        return undoRedo(true);
      case "shell-pane":
        return insertNewPane({ kind: "shell" }) !== null;
      case "history-pane":
        return openRootSettings("history");
      case "pipe-flow":
        return planAndApply({ type: "toggle-pipe-flow" });
      case "group-meta":
        return planAndApply({ type: "cycle-pipe-meta", presets: GROUP_PRESETS });
      case "strip-cycle":
        return planAndApply({ type: "cycle-strip-position" });
      case "toggle-floating":
        return toggleFloatingNode();
      case "input-exclusive": {
        if (!layout) return false;
        layout.controls.toggleInputExclusive();
        return true;
      }
      case "layer-prev":
      case "layer-next": {
        const plan = planLayoutAction(history.doc, actionGeometry(), {
          type: "focus-relative-layer",
          step: actionId === "layer-next" ? 1 : -1,
        });
        if (plan.commands.length === 0) return false;
        const changed = applyCommands(plan.commands, plan.label);
        if (changed && plan.targetLayerId) {
          layout?.controls.revealLayer(plan.targetLayerId);
        }
        return changed;
      }
      case "overlay": {
        const doc = history.doc;
        const layer = getLayer(doc, LAYER_OVERLAY);
        if (!layer) return false;
        const open = isLayerVisible(layer);
        const targetLayer = open ? LAYER_WORKBENCH : LAYER_OVERLAY;
        const commands: LayoutCommand[] = [
          { type: "set-layer-visible", layerId: LAYER_OVERLAY, visible: !open },
        ];
        if (getLayer(doc, targetLayer)) {
          commands.push({ type: "focus-layer", layerId: targetLayer });
        }
        const changed = applyCommands(commands, open ? "overlay-hide" : "overlay-show");
        if (changed && getLayer(history.doc, targetLayer)) {
          layout?.controls.revealLayer(targetLayer);
        }
        return changed;
      }
      case "layers":
        if (!layout) return false;
        layout.overlays.toggleLayers();
        return true;
      case "settings": {
        if (!layout) return false;
        const state = layout.overlays.getSettingsState();
        if (state.open) {
          layout.overlays.closePipeSettings();
          return true;
        }
        return openRootSettings("tabs");
      }
      case "shortcuts": {
        if (!layout) return false;
        const state = layout.overlays.getSettingsState();
        const root = rootPipeId();
        if (state.open && state.activeTab === "keys" && state.pipeId === root) {
          layout.overlays.closePipeSettings();
          return true;
        }
        return openRootSettings("keys");
      }
      case "launcher":
        toggleLauncher();
        return true;
      case "scenario":
        switchScenario(scenarioId === "code-graph" ? "blender" : "code-graph");
        return true;
      case "theme": {
        if (!layout) return false;
        const index = THEME_OPTIONS.indexOf(
          themePreference as (typeof THEME_OPTIONS)[number],
        );
        const next = THEME_OPTIONS[(index + 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length]!;
        layout.controls.setTheme(next);
        return true;
      }
      case "density": {
        if (!layout) return false;
        const index = DENSITY_OPTIONS.indexOf(
          densityPreference as (typeof DENSITY_OPTIONS)[number],
        );
        const next = DENSITY_OPTIONS[(index + 1 + DENSITY_OPTIONS.length) % DENSITY_OPTIONS.length]!;
        layout.controls.setDensity(next);
        return true;
      }
      case "locale": {
        const index = LOCALE_OPTIONS.indexOf(
          localePreference as (typeof LOCALE_OPTIONS)[number],
        );
        const next = LOCALE_OPTIONS[(index + 1 + LOCALE_OPTIONS.length) % LOCALE_OPTIONS.length]!;
        preferencesProvider.setLocale(next);
        return true;
      }
      case "pick": {
        if (!layout) return false;
        const active = activePaneId();
        if (!active) return false;
        const current = layout.controls.getPickedNodeId();
        layout.controls.pickNode(current === active ? null : active);
        return true;
      }
      case "fit-camera":
        if (!layout) return false;
        layout.controls.fitCamera();
        return true;
      case "reset":
        return resetCurrentScenario();
      case "help":
        if (!layout) return false;
        layout.overlays.toggleHelp();
        return true;
      case "quit":
        options.onQuit?.();
        return true;
      default:
        return false;
    }
  }

  function runAction(actionId: string): boolean {
    const handled = runActionInternal(actionId);
    if (handled) persist();
    return handled;
  }

  // --- top / bottom chrome rendering -------------------------------------
  interface ToolbarButton {
    actionId: string;
    rect: TuiRect;
    label: string;
  }
  let toolbarButtons: ToolbarButton[] = [];

  const toolbarVisible = (): boolean => {
    const layer = getLayer(history.doc, DEMO_TOOLBAR_LAYER_ID);
    return Boolean(layer && isLayerVisible(layer));
  };
  const statusVisible = (): boolean => {
    const layer = getLayer(history.doc, DEMO_STATUS_LAYER_ID);
    return Boolean(layer && isLayerVisible(layer));
  };

  const toolbarButtonAt = (col: number, row: number): ToolbarButton | null => {
    for (const button of toolbarButtons) {
      const r = button.rect;
      if (col >= r.x && col < r.x + r.width && row >= r.y && row < r.y + r.height) {
        return button;
      }
    }
    return null;
  };

  function renderTopBar(
    grid: CellGrid,
    rect: TuiRect,
    hitMap: TuiHitMap,
    theme: TuiTheme,
  ): void {
    toolbarButtons = [];
    if (rect.width <= 0 || rect.height <= 0) return;
    grid.fill(rect, " ", { fg: theme.fg, bg: theme.stripBg });
    const items: Array<{ actionId: string; label: string }> = [
      { actionId: "scenario", label: `[Scenario: ${scenarioId}]` },
      { actionId: "add-pane", label: "[+Pane]" },
      { actionId: "toggle-floating", label: "[Float]" },
      { actionId: "layers", label: "[Layers]" },
      { actionId: "settings", label: "[Settings]" },
      { actionId: "launcher", label: "[Launcher]" },
      { actionId: "theme", label: "[Theme]" },
      { actionId: "locale", label: "[Lang]" },
      { actionId: "help", label: "[?]" },
    ];
    let cursorX = rect.x;
    const right = rect.x + rect.width;
    for (const item of items) {
      if (cursorX >= right) break;
      const available = right - cursorX;
      const text = item.label.length > available ? `${item.label.slice(0, Math.max(0, available - 1))}…` : item.label;
      if (!text) break;
      const width = Math.min(available, Array.from(text).reduce((sum, ch) => sum + (ch.codePointAt(0)! >= 0x1100 ? 2 : 1), 0));
      const out = text.length > available ? text.slice(0, Math.max(0, available)) : text;
      if (width <= 0) break;
      const color =
        item.actionId === "scenario" || item.actionId === "add-pane"
          ? theme.accent
          : item.actionId === "help"
            ? theme.danger
            : theme.fg;
      grid.text(cursorX, rect.y, out, { fg: color, bg: theme.stripBg, bold: item.actionId === "scenario" }, available);
      const buttonRect: TuiRect = { x: cursorX, y: rect.y, width, height: 1 };
      toolbarButtons.push({ actionId: item.actionId, rect: buttonRect, label: item.label });
      hitMap.add({
        kind: "overlay",
        rect: buttonRect,
        action: actionIdForToolbarHit(item.actionId),
        meta: { toolbar: true, actionId: item.actionId },
      });
      cursorX += width + 1;
    }
  }

  const actionIdForToolbarHit = (actionId: string): string => `toolbar:${actionId}`;

  function renderBottomBar(
    grid: CellGrid,
    rect: TuiRect,
    hitMap: TuiHitMap,
    theme: TuiTheme,
  ): void {
    void hitMap;
    if (rect.width <= 0 || rect.height <= 0) return;
    grid.fill(rect, " ", { fg: theme.fg, bg: theme.surface });
    const doc = history.doc;
    const layer = activeLayer(doc);
    const paneId = layer?.activePaneId ?? null;
    const paneNode = paneId ? doc.nodes[paneId] : null;
    const paneLabel =
      paneNode?.kind === "pane"
        ? paneNode.title?.trim() || paneNode.id
        : paneId ?? tx("demo.status.noPane", "no pane");
    const layerLabel = layer
      ? layer.name?.trim() || layer.id
      : tx("demo.status.noLayer", "no layer");
    const mode = resolveResizeMode(doc);
    const camera = layout?.controls.getCamera() ?? { x: 0, y: 0 };
    const camX = Math.round(camera.x);
    const camY = Math.round(camera.y);
    const exclusive = layout?.controls.getInputExclusive() ?? false;
    const picked = layout?.controls.getPickedNodeId() ?? null;
    const runs: Array<{ text: string; fg: typeof theme.fg; bg?: typeof theme.bg; bold?: boolean }> = [
      { text: layerLabel, fg: theme.accent, bg: theme.surface, bold: true },
      { text: " · ", fg: theme.muted },
      { text: paneLabel, fg: theme.fg },
      { text: " · ", fg: theme.muted },
      { text: mode, fg: theme.accent, bg: theme.surface, bold: true },
      { text: ` · cam (${camX},${camY})`, fg: theme.muted },
    ];
    if (exclusive) {
      runs.push({ text: " · EXCLUSIVE", fg: theme.exclusive, bg: theme.surface, bold: true });
    }
    if (picked) {
      runs.push({ text: ` · PICK: ${picked}`, fg: theme.warn, bg: theme.surface, bold: true });
    }
    runs.push({
      text: " · Alt+T · Alt+V · Alt+Shift+L · F1",
      fg: theme.muted,
    });
    grid.withClip(rect, () => {
      let x = rect.x;
      const right = rect.x + rect.width;
      for (const runInfo of runs) {
        if (x >= right) break;
        const text = runInfo.text;
        grid.text(
          x,
          rect.y,
          text,
          {
            fg: runInfo.fg,
            ...(runInfo.bg ? { bg: runInfo.bg } : {}),
            ...(runInfo.bold ? { bold: true } : {}),
          },
          right - x,
        );
        x += text.length;
      }
    });
  }

  // --- hooks --------------------------------------------------------------
  const hooks = {
    renderPaneLines: (ctx: TuiPaneRenderContext) => {
      if (ctx.pane.paneType === "shell" || paneKindOf(ctx.pane) === "shell") {
        const controller = ensureShellController(ctx.pane.id);
        if (controller) return controller.renderPaneLines(ctx);
      }
      return renderDemoPaneLines(ctx);
    },
    onPaneWindowAction: (
      layerId: LayerId,
      action: "minimize" | "maximize" | "dock" | "close",
    ) => {
      handlePaneFloatAction(layerId, action);
    },
  };

  const host = {
    history: historyProvider,
    shortcuts: shortcutProvider,
    preferences: preferencesProvider,
    serialization: {
      exportJson: () => exportJsonString(),
      importJson: (raw: string) => importJsonRaw(raw),
    },
    get topInsetRows(): number {
      return toolbarVisible() ? 1 : 0;
    },
    get bottomInsetRows(): number {
      return statusVisible() ? 1 : 0;
    },
    onToggleFloating: (nodeId?: NodeId) => {
      toggleFloatingNode(nodeId);
    },
    onOpenShell: () => {
      runActionInternal("shell-pane");
    },
    onDispatch: (commands: readonly LayoutCommand[]): LayoutDoc | undefined => {
      if (commands.length === 0) return undefined;
      const normalized = normalizeInsertedLayers(commands, history.doc);
      const label = normalized[0] ? describeCommand(normalized[0]) : "edit";
      const changed =
        normalized.length === 1
          ? history.apply(normalized[0]!, label)
          : history.applyBatch(normalized, label);
      if (!changed) return undefined;
      persist();
      return parkMetaLayers(history.doc);
    },
    renderTopBar,
    renderBottomBar,
  };

  // --- mount layout -------------------------------------------------------
  layout = mountTuiLayout({
    doc: parkMetaLayers(history.doc),
    cols,
    rows,
    capabilities: options.capabilities ?? { pointer: "full", wheelModifiers: true, truecolor: true },
    theme: themePreference,
    density: densityPreference,
    i18n,
    modifierKey: modifierPreference,
    ...(options.now ? { now: options.now } : {}),
    hooks,
    host,
  });

  // --- render -------------------------------------------------------------
  function render(): TuiFrame {
    const handle = layout;
    if (!handle) throw new Error("TUI demo is not mounted");
    handle.render();
    const result = handle.getLastRender();
    if (!result) throw new Error("TUI demo render result missing");
    let frame = result.frame;
    if (launcherOpen) {
      const theme = resolveTuiRenderTheme(history.doc, themePreference, false);
      launcher.renderOverlay(result.grid, cols, rows, result.hitMap, theme);
      frame = result.grid.toFrame();
      result.frame = frame;
      launcherRenderedOpen = true;
      previousLauncherFrame = true;
    } else if (previousLauncherFrame) {
      previousLauncherFrame = false;
      frame = result.grid.toFrame();
      result.frame = frame;
    }
    options.onRender?.(frame);
    return frame;
  }

  // --- input routing ------------------------------------------------------
  const isLauncherShortcut = (event: TuiKeyEvent): boolean => {
    const key = normalizeEventKey(event.key);
    return (
      key === "P" &&
      event.alt === true &&
      event.ctrl !== true &&
      event.meta !== true &&
      event.shift !== true
    ) || (
      key === "P" &&
      event.ctrl === true &&
      event.alt !== true &&
      event.meta !== true &&
      event.shift !== true
    );
  };

  const matchingActionForEvent = (event: TuiKeyEvent): string | null => {
    const combo = comboFromKeyEvent(event);
    if (!combo) return null;
    for (const id of ACTION_IDS) {
      const keys = shortcutKeys[id] ?? [];
      for (const raw of keys) {
        if (normalizeShortcutCombo(raw) === combo) return id;
      }
    }
    return null;
  };

  const overlaysOpen = (): boolean => {
    if (!layout) return false;
    const state = layout.overlays.getSettingsState();
    return state.open || layout.overlays.isLayersOpen() || layout.overlays.isHelpOpen();
  };

  const routeLauncherKey = (event: TuiKeyEvent): boolean => {
    const key = normalizeEventKey(event.key);
    const enter = key === "Enter" && event.ctrl !== true && event.alt !== true;
    const handled = launcher.handleEvent(event);
    if (enter && launcher.getMode() === "launcher" && launcherOpen) {
      setLauncherOpen(false);
    }
    if (handled instanceof Promise) {
      void handled.then(() => {
        if (!destroyed) render();
      });
      return true;
    }
    return Boolean(handled) || true;
  };

  const routeLauncherPointer = (event: TuiPointerEvent): boolean => {
    if (!launcherRenderedOpen) render();
    const last = layout?.getLastRender();
    const hit = last?.hitMap.hitTest(event.col, event.row) ?? null;
    const isItem = hit?.action === "launcher-item";
    const handled = launcher.handleEvent(event);
    if (isItem && (event.kind === "click" || event.kind === "up")) {
      setLauncherOpen(false);
    }
    if (handled instanceof Promise) {
      void handled.then(() => {
        if (!destroyed) render();
      });
      return true;
    }
    return Boolean(handled);
  };

  const handleShellEvent = (event: TuiEvent): boolean => {
    const controller = activeShellController();
    if (!controller) return false;
    const result = controller.handleEvent(event);
    if (result instanceof Promise) {
      void result.then(() => {
        if (!destroyed) render();
      });
      return true;
    }
    return Boolean(result);
  };

  function dispatchEvent(event: TuiEvent): boolean {
    if (destroyed || !layout) return false;
    if (event.type === "resize") {
      cols = Math.max(1, Math.floor(finiteOr(event.cols, cols)));
      rows = Math.max(1, Math.floor(finiteOr(event.rows, rows)));
      layout.resize(cols, rows);
      render();
      return true;
    }
    if (event.type === "key") {
      if (isLauncherShortcut(event)) {
        toggleLauncher();
        render();
        return true;
      }
      if (launcherOpen) {
        routeLauncherKey(event);
        render();
        return true;
      }
      if (overlaysOpen()) {
        const handled = layout.dispatchEvent(event);
        render();
        return handled;
      }
      const actionId = matchingActionForEvent(event);
      if (actionId) {
        const run = runAction(actionId);
        render();
        return run || true;
      }
      const shellActive = activeShellController() !== null;
      if (shellActive) {
        const plainKey = event.alt !== true && event.ctrl !== true && event.meta !== true;
        if (plainKey || event.key === "Escape" || event.key === "Tab" || event.key === "Enter" || event.ctrl === true) {
          if (handleShellEvent(event)) {
            render();
            return true;
          }
        }
      }
      const handled = layout.dispatchEvent(event);
      render();
      return handled;
    }
    if (event.type === "text") {
      if (launcherOpen) {
        routeLauncherKeyEventFromText(event.text);
        render();
        return true;
      }
      if (overlaysOpen()) {
        const handled = layout.dispatchEvent(event);
        render();
        return handled;
      }
      if (activeShellController()) {
        handleShellEvent(event);
        render();
        return true;
      }
      const handled = layout.dispatchEvent(event);
      if (handled) render();
      return handled;
    }
    if (event.type === "pointer") {
      if (launcherOpen) {
        const handled = routeLauncherPointer(event);
        render();
        return handled || true;
      }
      if (overlaysOpen()) {
        const handled = layout.dispatchEvent(event);
        render();
        return handled;
      }
      const button = event.button ?? "left";
      if (button === "left") {
        const toolbarButton = toolbarButtonAt(event.col, event.row);
        if (toolbarButton) {
          if (event.kind === "down") {
            return true;
          }
          if (event.kind === "up" || event.kind === "click") {
            runAction(toolbarButton.actionId);
            render();
            return true;
          }
        }
      }
      if (event.kind === "click" || event.kind === "down" || event.kind === "up") {
        if (activeShellController() !== null) {
          if (handleShellEvent(event)) {
            render();
            return true;
          }
        }
      }
      const handled = layout.dispatchEvent(event);
      render();
      return handled;
    }
    const handled = layout.dispatchEvent(event);
    render();
    return handled;
  }

  const routeLauncherKeyEventFromText = (text: string): void => {
    const result = launcher.handleEvent({ type: "text", text });
    if (result instanceof Promise) {
      void result.then(() => {
        if (!destroyed) render();
      });
    }
  };

  // --- public handle ------------------------------------------------------
  const handle: TuiDemoHandle = {
    getDoc: () => history.doc,
    getHistory: () => history,
    getLayoutHandle: () => layout!,
    getScenario: () => scenarioId,
    switchScenario: (id: ScenarioId) => {
      switchScenario(id);
      if (layout) render();
    },
    getLocale: () => localeResolved,
    setLocale: (locale: DemoLocalePreference) => {
      preferencesProvider.setLocale(locale);
      if (layout) {
        layout.controls.setI18n(i18n);
        render();
      }
    },
    render,
    dispatchEvent,
    resize: (nextCols: number, nextRows: number) => {
      cols = Math.max(1, Math.floor(finiteOr(nextCols, cols)));
      rows = Math.max(1, Math.floor(finiteOr(nextRows, rows)));
      layout?.resize(cols, rows);
      render();
    },
    runAction: (actionId: string) => runAction(actionId),
    isLauncherOpen: () => launcherOpen,
    toggleLauncher: (open?: boolean) => {
      toggleLauncher(open);
      if (layout) render();
    },
    exportJson: () => exportJsonString(),
    importJson: (raw: string) => {
      const result = importJsonRaw(raw);
      if (result.ok && layout) render();
      return result;
    },
    destroy: () => {
      destroyed = true;
      for (const controller of shellControllers.values()) controller.destroy();
      shellControllers.clear();
      launcher.destroy();
      layout?.destroy();
      layout = null;
      floatingOrigins.clear();
      toolbarButtons = [];
    },
  };

  // Initial full render (also runs host chrome callbacks).
  render();
  return handle;
}
