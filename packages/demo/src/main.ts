/**
 * Demo app (v0.1.0 model): window shell, toolbar, layers panel, status bar,
 * persistence, fps meter, pop-out surfaces and the mock code-graph workbench.
 *
 * The renderer owns layout; this file owns *decisions*. Every mutation is a
 * `LayoutCommand` applied to an immutable doc by `createHistory`, then pushed
 * into the DOM adapter with `handle.update()`.
 */
import {
  LAYOUT_VERSION,
  applyCommand,
  createHistory,
  createPipe,
  describeCommand,
  deserialize,
  findNodePosition,
  getLayer,
  getNode,
  getPane,
  getPipe,
  nextId,
  nodeExtent,
  paneCount,
  parentOf,
  resolvePipeTraits,
  serialize,
  validateCommand,
  type Layer,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutHistory,
  type NodeId,
  type Pane,
  type PaneId,
  type Pipe,
  type Size,
} from "@niri-layout/core";
import {
  mountLayout,
  openSurface,
  type DensityMode,
  type DensityName,
  type InteractionConfig,
  type LayoutHandle,
  type Surface,
  type ThemeMode,
  type ThemeName,
  type SurfaceKind,
} from "@niri-layout/dom";
import {
  ALL_PANE_KINDS,
  DEMO_BOUNDS,
  LAYER_OVERLAY,
  LAYER_WORKBENCH,
  OVERLAY_HIDDEN,
  OVERLAY_SHOWN,
  STORAGE_KEY,
  loadShellEditorMode,
  makePane,
  paneKindOf,
  saveShellEditorMode,
  resolveNewPaneKind,
  escapeHtml,
  type PaneKind,
  type ShellEditorMode,
} from "./layoutDoc.ts";
import {
  SCENARIOS,
  isScenarioId,
  scenarioSeed,
  type ScenarioId,
} from "./scenarios.ts";
import {
  createMemoryShellStateStore,
  type ShellEditorLoader,
  type ShellHost,
} from "@niri-layout/shell-web";
import { createDemoPaneHooks } from "./demoHooks.ts";
import { DEMO_HISTORY_EVENT, renderHistoryPane } from "./extraPanes.ts";
import {
  comboFromEvent,
  createShortcutManager,
  formatCombo,
  type ShortcutDefinition,
} from "./shortcuts.ts";
import { DEFAULT_ACTION_KEYS, EDITOR_KEYBINDINGS } from "./keymap.ts";
import {
  APP_LOCALES,
  createAppI18n,
  isAppLocale,
  loadLocale,
  saveLocale,
  syncDocumentLocale,
  type AppLocale,
} from "./i18n.ts";
import type { I18n, MessageParams } from "@niri-layout/i18n";

let appLocale: AppLocale = loadLocale();
const i18n: I18n = createAppI18n(appLocale);
const t = (key: string, params?: MessageParams): string => i18n.t(key, params);
const hasKey = (key: string): boolean => i18n.has(key);
const tx = (key: string, fallback: string, params?: MessageParams): string =>
  hasKey(key) ? i18n.t(key, params) : fallback;
syncDocumentLocale(i18n);

/** Pane kinds offered by the settings `newPaneType` select (labels follow locale). */
function paneTypeChoices(): Array<{ id: string; label: string }> {
  return ALL_PANE_KINDS.map((kind) => ({
    id: kind,
    label: tx(`demo.panes.kinds.${kind}.label`, kind),
  }));
}

const SAVE_DEBOUNCE_MS = 200;
const THEME_STORAGE_KEY = "niri-layout-demo/theme";
const THEME_ORDER: readonly ThemeMode[] = ["auto", "day", "night", "warm"];
const DENSITY_STORAGE_KEY = "niri-layout-demo/density";
const DENSITY_ORDER: readonly DensityMode[] = ["auto", "compact", "default", "touch"];
const DRAG_PREVIEW_STORAGE_KEY = "niri-layout-demo/dragPreview";
const SCENARIO_STORAGE_KEY = "niri-layout-demo/scenario";

function loadScenario(): ScenarioId {
  try {
    const raw = window.localStorage.getItem(SCENARIO_STORAGE_KEY);
    if (isScenarioId(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "code-graph";
}

let scenarioId: ScenarioId = loadScenario();
let scenarioSelect: HTMLSelectElement | null = null;
let localeSelect: HTMLSelectElement | null = null;
let localeCaptionEl: HTMLElement | null = null;
let scenarioCaptionEl: HTMLElement | null = null;
type DragPreviewMode = "label" | "element";

function loadDragPreviewMode(): DragPreviewMode {
  try {
    return window.localStorage.getItem(DRAG_PREVIEW_STORAGE_KEY) === "element" ? "element" : "label";
  } catch {
    return "label";
  }
}

function loadThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "auto" || raw === "day" || raw === "night" || raw === "warm") return raw;
  } catch {
    // ignore storage errors
  }
  return "auto";
}

function resolveDocumentTheme(mode: ThemeMode): ThemeName {
  if (mode !== "auto") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day";
}

function loadDensityMode(): DensityMode {
  try {
    const raw = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    if (raw === "auto" || raw === "compact" || raw === "default" || raw === "touch") return raw;
  } catch {
    // ignore storage errors
  }
  return "auto";
}

function resolveDocumentDensity(mode: DensityMode): DensityName {
  if (mode !== "auto") return mode;
  return window.matchMedia("(pointer: coarse)").matches ? "touch" : "default";
}

let themeMode: ThemeMode = loadThemeMode();
let themeButton: HTMLButtonElement | null = null;
let densityMode: DensityMode = loadDensityMode();
let densityButton: HTMLButtonElement | null = null;
let dragPreviewMode: DragPreviewMode = loadDragPreviewMode();
let dragPreviewButton: HTMLButtonElement | null = null;
let shellEditorMode: ShellEditorMode = loadShellEditorMode();
let shellEditorButton: HTMLButtonElement | null = null;

function themeLabel(theme: ThemeName, mode: ThemeMode): string {
  if (mode === "day") return t("demo.themes.day");
  if (mode === "night") return t("demo.themes.night");
  if (mode === "warm") return t("demo.themes.warm");
  return theme === "night" ? t("demo.themes.autoNight") : t("demo.themes.autoDay");
}

function applyDocumentTheme(theme: ThemeName, mode: ThemeMode = themeMode): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = theme === "night" ? "dark" : "light";
  if (themeButton) {
    themeButton.textContent = t("demo.themes.button", { label: themeLabel(theme, mode) });
    themeButton.title = t("demo.themes.buttonTitle");
  }
}

function densityLabel(density: DensityName, mode: DensityMode): string {
  if (mode === "compact") return t("demo.density.compact");
  if (mode === "touch") return t("demo.density.touch");
  if (mode === "default") return t("demo.density.default");
  return density === "touch" ? t("demo.density.autoTouch") : t("demo.density.autoDefault");
}

function applyDocumentDensity(density: DensityName, mode: DensityMode = densityMode): void {
  document.documentElement.dataset.density = density;
  document.documentElement.dataset.densityMode = mode;
  if (densityButton) {
    densityButton.textContent = t("demo.density.button", { label: densityLabel(density, mode) });
    densityButton.title = t("demo.density.buttonTitle");
  }
}

function dragPreviewLabel(mode: DragPreviewMode = dragPreviewMode): string {
  return t(mode === "element" ? "demo.dragPreview.element" : "demo.dragPreview.title");
}

function applyDragPreviewButton(): void {
  if (!dragPreviewButton) return;
  dragPreviewButton.textContent = t("demo.dragPreview.button", { label: dragPreviewLabel() });
  dragPreviewButton.classList.toggle("is-on", dragPreviewMode === "element");
  dragPreviewButton.title = t("demo.dragPreview.buttonTitle");
}

function applyShellEditorButton(): void {
  if (!shellEditorButton) return;
  shellEditorButton.textContent = t("demo.shellEditor.button", {
    label: t(shellEditorMode === "plain" ? "demo.shellEditor.plain" : "demo.shellEditor.codeMirror"),
  });
  shellEditorButton.classList.toggle("is-on", shellEditorMode === "auto");
  shellEditorButton.title = t("demo.shellEditor.buttonTitle");
}

applyDocumentTheme(resolveDocumentTheme(themeMode), themeMode);
applyDocumentDensity(resolveDocumentDensity(densityMode), densityMode);

const INTERACTION: InteractionConfig = {
  dragThreshold: 4,
  dragSource: "header",
  dragPreview: dragPreviewMode,
  resizeStep: 40,
};

const GROUP_PRESETS: readonly { label: string; color: string }[] = [
  { label: "Editors", color: "#4aa8ff" },
  { label: "Docs", color: "#5eead4" },
  { label: "Review", color: "#c39dff" },
  { label: "Scratch", color: "#f0b072" },
  { label: "Notes", color: "#8fd47a" },
];

// --- element handles ------------------------------------------------------

function need<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error(`demo: missing element ${selector}`);
  return node as T;
}

const layoutEl = need("#layout");
const actionsEl = need("#actions");
const chipEl = need("#chip");
const chipTextEl = need("#chip-text");
const chipDismissEl = need<HTMLButtonElement>("#chip-dismiss");

const statusPanesEl = need("#status-panes");
const statusPipesEl = need("#status-pipes");
const statusLayersEl = need("#status-layers");
const statusActiveEl = need("#status-active");
const statusCommandEl = need("#status-command");
const statusGeometryEl = need("#status-geometry");
const statusFpsEl = need("#status-fps");
const emptyHintEl = need("#empty-hint");

const layersEl = need("#layers");
const layerListEl = need("#layer-list");
const overlayToggleEl = need<HTMLButtonElement>("#overlay-toggle");

const helpEl = need("#help");
const helpButton = need<HTMLButtonElement>("#help-button");
const helpCloseEl = need<HTMLButtonElement>("#help-close");

let importDraft = "";
let shortcutsListEl: HTMLElement | null = null;
let shortcutsSearchEl: HTMLInputElement | null = null;

// --- i18n chrome refresh ---------------------------------------------------

let helpInitialHtml: string | null = null;

function refreshHelpLocalized(): void {
  const body = helpEl.querySelector<HTMLElement>(".sheet-body");
  if (!body) return;
  if (helpInitialHtml === null) helpInitialHtml = body.innerHTML;
  if (appLocale === "en_US") {
    if (body.innerHTML !== helpInitialHtml) body.innerHTML = helpInitialHtml;
    return;
  }
  const sections: ReadonlyArray<{ id: string; fields: readonly string[] }> = [
    { id: "keyboard", fields: ["focus", "move", "movePipe", "resize", "escape", "toggles", "addClose", "panes", "undo", "editor"] },
    { id: "pointer", fields: ["dragPane", "clickChip", "settingsTab", "wheel", "empty", "add", "edges", "clickEdge", "longPress", "doubleClick", "touch"] },
    { id: "model", fields: ["body"] },
    { id: "theme", fields: ["body"] },
    { id: "popouts", fields: ["body"] },
    { id: "demo", fields: ["body"] },
  ];
  const parts = sections.map(({ id, fields }) => {
    const title = escapeHtml(t(`demo.help.sections.${id}.title`));
    const items = fields
      .map((field) => {
        const text = escapeHtml(t(`demo.help.sections.${id}.${field}`));
        return `<p class="muted">${text}</p>`;
      })
      .join("");
    return `<section><h3>${title}</h3>${items}</section>`;
  });
  body.innerHTML = parts.join("");
}

function refreshI18nChrome(): void {
  document.title = t("demo.app.title");
  actionsEl.setAttribute("aria-label", t("demo.app.toolbarAria"));
  layoutEl.setAttribute("aria-label", t("demo.app.layoutAria"));
  chipDismissEl.setAttribute("aria-label", t("demo.app.chip.dismissAria"));
  helpButton.title = t("demo.app.helpButton.title");
  helpButton.setAttribute("aria-label", t("demo.app.helpButton.ariaLabel"));

  const emptyTitle = emptyHintEl.querySelector("h1");
  const emptyBody = emptyHintEl.querySelector("p");
  if (emptyTitle) emptyTitle.textContent = t("demo.app.emptyHint.title");
  if (emptyBody) emptyBody.textContent = t("demo.app.emptyHint.body");

  layersEl.setAttribute("aria-label", t("demo.layers.ariaLabel"));
  layerListEl.setAttribute("aria-label", t("demo.layers.listAria"));
  const heads = layersEl.querySelectorAll<HTMLElement>("h2 span");
  if (heads[0]) heads[0].textContent = t("demo.layers.heading");
  if (heads[1]) heads[1].textContent = t("demo.layers.top");
  const note = layersEl.querySelector<HTMLElement>(".layers-note");
  if (note) note.textContent = t("demo.layers.note");

  const statusLabelMap: Array<[string, string]> = [
    ["#status-panes", "demo.status.labels.panes"],
    ["#status-pipes", "demo.status.labels.pipes"],
    ["#status-layers", "demo.status.labels.layers"],
    ["#status-command", "demo.status.labels.cmd"],
  ];
  for (const [id, key] of statusLabelMap) {
    const value = document.querySelector(id);
    const label = value?.parentElement?.querySelector("i");
    if (label) label.textContent = t(key);
  }

  const setText = (selector: string, key: string): void => {
    const node = document.querySelector<HTMLElement>(selector);
    if (node) node.textContent = t(key);
  };
  const setAttr = (selector: string, attr: string, key: string): void => {
    const node = document.querySelector<HTMLElement>(selector);
    if (node) node.setAttribute(attr, t(key));
  };
  setText("#help-title", "demo.help.title");
  setAttr("#help-close", "aria-label", "demo.help.closeAria");
  refreshHelpLocalized();

  for (const [id, button] of actionButtons) {
    const action = actionById.get(id);
    if (!action) continue;
    button.title = actionHint(action);
    if (id !== "undo" && id !== "redo") button.textContent = actionLabel(action);
  }
  if (scenarioSelect) {
    for (const option of Array.from(scenarioSelect.options)) {
      option.textContent = tx(`demo.scenarios.${option.value}.label`, option.value);
    }
    scenarioSelect.value = scenarioId;
    scenarioSelect.setAttribute("aria-label", t("demo.toolbar.scenario.ariaLabel"));
  }
  const scenarioField = scenarioSelect?.closest<HTMLElement>(".scenario-field");
  if (scenarioField) {
    scenarioField.title = t("demo.toolbar.scenario.title");
    const caption = scenarioField.querySelector("span");
    if (caption) caption.textContent = t("demo.toolbar.scenario.caption");
  }
  if (localeSelect) {
    for (const option of Array.from(localeSelect.options)) {
      if (isAppLocale(option.value)) option.textContent = t(`demo.locales.${option.value}`);
    }
    localeSelect.value = appLocale;
    localeSelect.setAttribute("aria-label", t("demo.toolbar.language.ariaLabel"));
  }
  const localeField = localeSelect?.closest<HTMLElement>(".locale-field");
  if (localeField) {
    localeField.title = t("demo.toolbar.language.title");
    const caption = localeField.querySelector("span");
    if (caption) caption.textContent = t("demo.toolbar.language.caption");
  }
  if (scenarioCaptionEl) scenarioCaptionEl.textContent = t("demo.toolbar.scenario.caption");
  if (localeCaptionEl) localeCaptionEl.textContent = t("demo.toolbar.language.caption");
  if (addKindSelect) {
    for (const option of Array.from(addKindSelect.options)) {
      option.textContent = tx(`demo.panes.kinds.${option.value}.label`, option.value);
    }
    addKindSelect.setAttribute("aria-label", t("demo.toolbar.addPanes.kindAria"));
    const field = addKindSelect.closest<HTMLElement>(".add-panes-field");
    if (field) field.title = t("demo.toolbar.addPanes.title");
  }
  if (addCountInput) addCountInput.setAttribute("aria-label", t("demo.toolbar.addPanes.countAria"));
  const addButton = document.querySelector<HTMLElement>("#add-count-button");
  if (addButton) {
    addButton.title = t("demo.toolbar.addPanes.buttonTitle");
    addButton.setAttribute("aria-label", t("demo.toolbar.addPanes.buttonAria"));
  }
  applyDocumentTheme(resolveDocumentTheme(themeMode), themeMode);
  applyDocumentDensity(resolveDocumentDensity(densityMode), densityMode);
  applyDragPreviewButton();
}

function setAppLocale(next: AppLocale): void {
  if (next === appLocale) return;
  appLocale = next;
  saveLocale(next);
  i18n.setLocale(next);
  syncDocumentLocale(i18n);
  refreshI18nChrome();
  handle?.invalidate();
  renderStatus();
  renderLayers();
  window.dispatchEvent(new Event(DEMO_HISTORY_EVENT));
}

// --- boot: restore from localStorage or seed ------------------------------

interface Boot {
  doc: LayoutDoc;
  errors: string[];
  restored: boolean;
}

function boot(): Boot {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (!raw) return { doc: scenarioSeed(scenarioId), errors: [], restored: false };
  const { doc, errors } = deserialize(raw);
  // A hopeless payload (unparseable JSON) falls back to the demo layout.
  if (errors.some((error) => error.startsWith("parse:"))) {
    return { doc: scenarioSeed(scenarioId), errors, restored: false };
  }
  return { doc, errors, restored: true };
}

const bootState = boot();
const history: LayoutHistory = createHistory(bootState.doc, {
  bounds: DEMO_BOUNDS,
  recordFocus: false,
});

// A detached layer lived in a pop-out window/tab. After a reload that window
// is gone, so dispatch `set-layer-detached: false` to bring the layer back.
// The boot repair is not an undo step.
let reattachedLayers = 0;
for (const layer of history.doc.layers) {
  if (!layer.detached) continue;
  if (history.apply({ type: "set-layer-detached", layerId: layer.id, detached: false })) {
    reattachedLayers += 1;
  }
}
if (reattachedLayers > 0) history.reset(history.doc);

let handle: LayoutHandle;
let lastCommand = bootState.restored
  ? reattachedLayers > 0
    ? t("demo.status.boot.reattached", { count: reattachedLayers })
    : t("demo.status.boot.restore")
  : scenarioId === "code-graph"
    ? t("demo.status.boot.seed")
    : `boot · ${scenarioId} seed`;

interface PopoutOrigin {
  layerId: LayerId;
  layerRootId: NodeId;
  sourceLayerId: LayerId;
  sourceRootId: NodeId;
  sourceIndex: number;
  branchId: NodeId;
  branchIsPipe: boolean;
  branchSize: Size | undefined;
  activePaneId: PaneId;
}

interface SurfaceRecord {
  kind: SurfaceKind;
  surface: Surface | null;
  detached: boolean;
  /** True once the surface actually detached its layer (distinguishes refusal). */
  opened: boolean;
  /** Set for the runtime pop-out layer holding the active pane/pipe branch. */
  popout?: PopoutOrigin;
}

const surfaces = new Map<LayerId, SurfaceRecord>();

// --- doc helpers ----------------------------------------------------------

function activeLayerOf(doc: LayoutDoc) {
  return getLayer(doc, doc.activeLayerId) ?? doc.layers.at(-1) ?? null;
}

function activePaneIdOf(doc: LayoutDoc): PaneId | null {
  return activeLayerOf(doc)?.activePaneId ?? null;
}

function activePaneOf(doc: LayoutDoc): Pane | null {
  return getPane(doc, activePaneIdOf(doc));
}

function rootPipeOf(doc: LayoutDoc): Pipe | null {
  const layer = activeLayerOf(doc);
  return layer ? getPipe(doc, layer.rootId) : null;
}

/** The pipe that directly owns the active pane (a pipe, always). */
function ownerPipeOfPane(doc: LayoutDoc, paneId: PaneId | null): Pipe | null {
  if (!paneId) return null;
  const position = findNodePosition(doc, paneId);
  if (!position) return null;
  return getPipe(doc, position.parentId);
}

/** The pipe the toolbar flow control / shortcuts act on. */
function activePipeOf(doc: LayoutDoc): Pipe | null {
  return ownerPipeOfPane(doc, activePaneIdOf(doc)) ?? rootPipeOf(doc);
}

/** Node that `set-node-size` addresses: panes are always children of a pipe. */
function sizeTargetOf(doc: LayoutDoc): NodeId | null {
  return activePaneIdOf(doc);
}

function countPipes(doc: LayoutDoc): number {
  return Object.values(doc.nodes).filter((node) => node.kind === "pipe").length;
}

function isOverlayOpen(doc: LayoutDoc): boolean {
  const layer = getLayer(doc, LAYER_OVERLAY);
  return (layer?.style?.opacity ?? "0") !== "0";
}

function overlayExists(doc: LayoutDoc): boolean {
  return getLayer(doc, LAYER_OVERLAY) !== null;
}

/** Nearest pipe that can be removed (everything but a layer root). */
function removablePipeOf(doc: LayoutDoc): Pipe | null {
  const pipe = ownerPipeOfPane(doc, activePaneIdOf(doc));
  if (!pipe) return null;
  return parentOf(doc, pipe.id) ? pipe : null;
}

/** Index just after the root-level branch that holds the active pane. */
function branchInsertIndex(doc: LayoutDoc, root: Pipe): number {
  let cursor: NodeId | null = activePaneIdOf(doc);
  const guard = new Set<NodeId>();
  while (cursor && !guard.has(cursor)) {
    guard.add(cursor);
    const parent = parentOf(doc, cursor);
    if (!parent) break;
    if (parent === root.id) return root.children.indexOf(cursor) + 1;
    cursor = parent;
  }
  return root.children.length;
}

function surfaceKindSummary(): string {
  if (surfaces.size === 0) return t("demo.status.surfaceNone");
  return [...surfaces.entries()].map(([layerId, record]) => `${layerId}:${record.kind}`).join(",");
}

// --- generated ids --------------------------------------------------------

function newPaneOfKind(kind: PaneKind): Pane {
  return makePane(kind, (id) => id in history.doc.nodes);
}

interface PaneLaunchOptions {
  id?: string;
  title?: string;
  size?: Size;
  pipeId?: NodeId;
}

function launchedPane(kind: string, options: PaneLaunchOptions = {}): Pane {
  if (!ALL_PANE_KINDS.includes(kind as PaneKind)) {
    throw new Error(`unknown pane kind "${kind}"; expected ${ALL_PANE_KINDS.join(" | ")}`);
  }
  let pane = newPaneOfKind(kind as PaneKind);
  if (options.id !== undefined) {
    if (!options.id || options.id in history.doc.nodes) {
      throw new Error(`invalid or duplicate pane id "${options.id}"`);
    }
    pane = { ...pane, id: options.id };
  }
  if (options.title !== undefined) pane = { ...pane, title: options.title };
  if (options.size !== undefined) pane = { ...pane, size: options.size };
  return pane;
}

function uniqueNodeId(prefix: string): string {
  for (;;) {
    const id = nextId(prefix);
    if (!(id in history.doc.nodes)) return id;
  }
}

// --- command plumbing -----------------------------------------------------

const describe = describeCommand;

/** Push the committed doc through history → renderer → chrome → storage. */
function afterChange(label: string): void {
  handle.update(history.doc);
  lastCommand = label;
  renderStatus();
  renderLayers();
  scheduleSave();
  focusActivePane();
}

function commit(label: string, commands: readonly LayoutCommand[]): boolean {
  const changed =
    commands.length === 1
      ? history.apply(commands[0]!, label)
      : history.applyBatch(commands, label);
  if (!changed) return false;
  afterChange(label);
  return true;
}

function emitHistoryEvent(): void {
  window.dispatchEvent(new Event(DEMO_HISTORY_EVENT));
}

/**
 * Chromium blurs a focused element that gets re-parented, and a committed move
 * re-parents the pane element. Recover the keyboard so chained shortcuts keep
 * working without another click.
 */
function restoreFocusIfLost(): void {
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.focusPane(paneId);
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.closest("#layout")) layoutEl.focus();
}

/** Commands coming from the renderer (pointer, keyboard, strip chip / "+"). */
function onLayoutCommand(command: LayoutCommand): void {
  if (command.type === "scroll") return; // runtime-only, never enters the doc
  if (!history.apply(command, describe(command))) return;
  lastCommand = describe(command);
  handle.update(history.doc);
  renderStatus();
  renderLayers();
  scheduleSave();
  emitHistoryEvent();
  restoreFocusIfLost();
}

/** Give the keyboard back to the layout after a toolbar interaction. */
function focusActivePane(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest("#layout")) return;
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.focusPane(paneId);
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.closest("#layout")) layoutEl.focus();
}

// --- toolbar actions ------------------------------------------------------

interface PaneInsertionTarget {
  /** Pipe whose inherited newPaneType trait chooses the default pane kind. */
  traitPipeId: NodeId;
  /** Pipe receiving insert-pane (or the root receiving a wrapper insert-pipe). */
  parentId: NodeId;
  /** New panes go into a fresh vertical pipe when active sits directly in root. */
  wrapNewPipe: boolean;
  index: number;
}

interface InsertPaneRequest {
  /** Explicit pane kind; omitted resolves the target pipe's newPaneType trait. */
  kind?: string;
  targetPipeId?: NodeId;
  options?: PaneLaunchOptions;
}

function insertionTarget(doc: LayoutDoc, targetPipeId?: NodeId): PaneInsertionTarget | null {
  const root = rootPipeOf(doc);
  if (!root) return null;
  if (targetPipeId !== undefined) {
    const target = getPipe(doc, targetPipeId);
    if (!target) throw new Error(`unknown pipe "${targetPipeId}"`);
    return {
      traitPipeId: target.id,
      parentId: target.id,
      wrapNewPipe: false,
      index: target.children.length,
    };
  }
  const active = activePaneIdOf(doc);
  const owner = ownerPipeOfPane(doc, active);
  const position = active ? findNodePosition(doc, active) : null;
  // Panes belong in a group pipe. When the active pane sits directly in the
  // horizontal root (e.g. right after Close all) or there is no pane yet, create a
  // fresh vertical pipe (default width = half the root viewport) around it.
  if (!owner || owner.id === root.id) {
    const index =
      position && position.parentId === root.id ? position.index + 1 : root.children.length;
    return {
      traitPipeId: root.id,
      parentId: root.id,
      wrapNewPipe: true,
      index,
    };
  }
  return {
    traitPipeId: owner.id,
    parentId: owner.id,
    wrapNewPipe: false,
    index: position ? position.index + 1 : owner.children.length,
  };
}

/**
 * Single creation primitive for every "new tab/pane" entry point in the demo:
 * empty-space click, Alt+T/toolbar add, strip/settings "+", JS shell
 * niri.addPane()/addPipe() and pop-out windows. Explicit kinds win; otherwise
 * the target pipe's inherited `newPaneType` trait is used (default JS shell).
 */
function insertNewPane(request: InsertPaneRequest = {}): string | null {
  const doc = history.doc;
  const target = insertionTarget(doc, request.targetPipeId);
  if (!target) return null;
  const kind = request.kind ?? resolveNewPaneKind(doc, target.traitPipeId);
  const pane = launchedPane(kind, request.options ?? {});
  if (target.wrapNewPipe) {
    const pipe = createPipe({
      id: uniqueNodeId("pipe"),
      flowAxis: "y",
      color: "#4aa8ff",
      children: [pane.id],
    });
    const changed = commit(`insert-pipe ${pipe.id} (pane ${pane.id})`, [
      { type: "insert-pipe", pipe, parentId: target.parentId, index: target.index, panes: [pane] },
      { type: "focus-pane", paneId: pane.id },
    ]);
    return changed ? pane.id : null;
  }
  const changed = commit(`insert-pane ${pane.id}`, [
    { type: "insert-pane", pane, parentId: target.parentId, index: target.index },
    { type: "focus-pane", paneId: pane.id },
  ]);
  return changed ? pane.id : null;
}

function addPane(): void {
  insertNewPane();
}

/** Used by the renderer's group strip "+" / settings "+ Pane" (and pop-out mounts). */
function addPaneToPipe(pipeId: NodeId): void {
  insertNewPane({ targetPipeId: pipeId });
}

/** Group strip name button: rename this pipe (pipeName is host-owned). */
function renamePipe(pipeId: NodeId): void {
  const pipe = getPipe(history.doc, pipeId);
  if (!pipe) return;
  const next = window.prompt(t("demo.dialogs.pipeName"), pipe.label ?? "");
  if (next === null) return;
  const label = next.trim();
  if (!label || label === pipe.label) return;
  commit(`set-pipe-meta ${pipeId} ${label}`, [{ type: "set-pipe-meta", pipeId, label }]);
}

function addPipeOfKind(kind: string | undefined = undefined, options: Omit<PaneLaunchOptions, "pipeId"> = {}): string | null {
  const doc = history.doc;
  const root = rootPipeOf(doc);
  if (!root) return null;
  const resolvedKind = kind ?? resolveNewPaneKind(doc, root.id);
  const pane = launchedPane(resolvedKind, options);
  const pipe = createPipe({
    id: uniqueNodeId("pipe"),
    flowAxis: "y",
    label: t("demo.groups.newGroup"),
    color: "#c39dff",
    children: [pane.id],
  });
  const changed = commit(`insert-pipe ${pipe.id}`, [
    { type: "insert-pipe", pipe, parentId: root.id, index: branchInsertIndex(doc, root), panes: [pane] },
    { type: "focus-pane", paneId: pane.id },
  ]);
  return changed ? pipe.id : null;
}

function addPipe(): void {
  addPipeOfKind();
}

function addHistoryPane(): void {
  insertNewPane({ kind: "history" });
}

function addShellPane(): void {
  insertNewPane({ kind: "shell" });
}

function jumpHistoryTo(target: number): void {
  let guard = 0;
  while (history.entries.length > target && history.canUndo && guard < 1000) {
    if (!history.undo()) break;
    guard += 1;
  }
  if (guard === 0) return;
  afterChange(`history → ${target} edit(s)`);
  emitHistoryEvent();
}

function closePane(): void {
  const paneId = activePaneIdOf(history.doc);
  if (!paneId) return;
  commit(`remove-pane ${paneId}`, [{ type: "remove-pane", paneId }]);
}

function closePipe(): void {
  const pipe = removablePipeOf(history.doc);
  if (!pipe) {
    notify(t("demo.notifications.closePipeRoot"), "warn");
    return;
  }
  commit(`remove-pipe ${pipe.id}`, [{ type: "remove-pipe", pipeId: pipe.id }]);
}

function togglePipeFlow(): void {
  const doc = history.doc;
  const pipe = activePipeOf(doc);
  if (!pipe) {
    notify(t("demo.notifications.selectPaneInPipe"), "warn");
    return;
  }
  const flow = resolvePipeTraits(doc, pipe.id).flow === "tabs" ? "scroll" : "tabs";
  commit(`set-pipe-flow ${pipe.id} ${flow}`, [{ type: "set-pipe-flow", pipeId: pipe.id, flow }]);
}

function cycleShellEditor(): void {
  shellEditorMode = shellEditorMode === "auto" ? "plain" : "auto";
  saveShellEditorMode(shellEditorMode);
  applyShellEditorButton();
  lastCommand = `shell-editor · ${shellEditorMode}`;
  renderStatus();
  notify(t("demo.notifications.shellEditor", { mode: shellEditorMode }), "info");
}

function cycleTheme(): void {
  const index = THEME_ORDER.indexOf(themeMode);
  themeMode = THEME_ORDER[(index + 1) % THEME_ORDER.length]!;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeMode);
  } catch {
    // ignore storage errors
  }
  if (handle) handle.setTheme(themeMode);
  else applyDocumentTheme(resolveDocumentTheme(themeMode), themeMode);
}

function cycleDensity(): void {
  const index = DENSITY_ORDER.indexOf(densityMode);
  densityMode = DENSITY_ORDER[(index + 1) % DENSITY_ORDER.length]!;
  try {
    window.localStorage.setItem(DENSITY_STORAGE_KEY, densityMode);
  } catch {
    // ignore storage errors
  }
  if (handle) handle.setDensity(densityMode);
  else applyDocumentDensity(resolveDocumentDensity(densityMode), densityMode);
}

function cycleDragPreview(): void {
  dragPreviewMode = dragPreviewMode === "label" ? "element" : "label";
  try {
    window.localStorage.setItem(DRAG_PREVIEW_STORAGE_KEY, dragPreviewMode);
  } catch {
    // ignore storage errors
  }
  handle?.setDragPreview(dragPreviewMode);
  applyDragPreviewButton();
  lastCommand = `drag-preview · ${dragPreviewMode}`;
  renderStatus();
}

function cycleGroupMeta(): void {
  const doc = history.doc;
  const pipe = activePipeOf(doc);
  if (!pipe) {
    notify(t("demo.notifications.selectPaneInPipe"), "warn");
    return;
  }
  const current = GROUP_PRESETS.findIndex(
    (preset) => preset.label === pipe.label && preset.color === pipe.color,
  );
  const next =
    GROUP_PRESETS[(current + 1 + GROUP_PRESETS.length) % GROUP_PRESETS.length] ?? GROUP_PRESETS[0]!;
  commit(`set-pipe-meta ${pipe.id} ${next.label}`, [
    { type: "set-pipe-meta", pipeId: pipe.id, label: next.label, color: next.color },
  ]);
}

function cycleStripPosition(): void {
  const doc = history.doc;
  const pipe = activePipeOf(doc);
  if (!pipe) return;
  const order = ["bottom", "top", "left", "right"] as const;
  const current = resolvePipeTraits(doc, pipe.id).stripPosition;
  const next = order[(order.indexOf(current) + 1) % order.length] ?? "bottom";
  commit(`set-pipe-strip-position ${pipe.id} ${next}`, [
    { type: "set-pipe-strip-position", pipeId: pipe.id, position: next },
  ]);
}

function focusRelativeLayer(step: -1 | 1): void {
  const doc = history.doc;
  const activeIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
  if (activeIndex < 0) return;
  for (let offset = 1; offset < doc.layers.length; offset += 1) {
    const index = activeIndex + step * offset;
    const layer = doc.layers[index];
    if (!layer) break;
    if (layer.detached) continue;
    focusLayer(layer.id);
    return;
  }
  notify(t("demo.notifications.noOtherLayer"), "warn");
}

function setNodeSize(value: string): void {
  const doc = history.doc;
  const target = sizeTargetOf(doc);
  if (!target) {
    notify(t("demo.notifications.selectPane"), "warn");
    return;
  }
  const size: Size = value === "fit" ? "fit" : value === "fill" ? "fill" : Number(value);
  if (typeof size === "number" && !Number.isFinite(size)) return;
  commit(`set-node-size ${target} ${String(size)}`, [{ type: "set-node-size", nodeId: target, size }]);
}

/** Focus changes never enter the undo stack (`recordFocus: false`). */
function undo(): void {
  if (!history.undo()) return;
  afterChange("undo");
}

function redo(): void {
  if (!history.redo()) return;
  afterChange("redo");
}

function resetDemo(): void {
  closeAllSurfaces();
  history.reset(scenarioSeed(scenarioId));
  handle.update(history.doc);
  lastCommand = scenarioId === "code-graph" ? `reset · ${t("demo.status.boot.seed")}` : `reset · ${scenarioId} seed`;
  renderStatus();
  renderLayers();
  scheduleSave();
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.scrollToPane(paneId, "center");
  focusActivePane();
  notify(t("demo.notifications.scenarioRestored", { scenario: scenarioId }), "info");
}

/** Close all children of the active layer's root (root settings Close all / JS shell close_all). */
function closeAllRoot(): void {
  const doc = history.doc;
  const layer = activeLayerOf(doc);
  const root = layer ? getPipe(doc, layer.rootId) : null;
  if (!root || root.children.length === 0) return;
  const commands: LayoutCommand[] = [];
  for (const childId of root.children) {
    const node = doc.nodes[childId];
    if (!node) continue;
    if (node.kind === "pane") commands.push({ type: "remove-pane", paneId: childId });
    else commands.push({ type: "remove-pipe", pipeId: childId });
  }
  if (commands.length > 0) commit("close-all", commands);
}

function addManyPanesOfKind(kind: PaneKind, count: number): void {
  const doc = history.doc;
  const pipe = ownerPipeOfPane(doc, activePaneIdOf(doc)) ?? rootPipeOf(doc);
  if (!pipe) return;
  const amount = Math.max(1, Math.min(500, Math.floor(Number.isFinite(count) ? count : 1)));
  const start = pipe.children.length;
  const commands: LayoutCommand[] = [];
  let last: Pane | null = null;
  for (let index = 0; index < amount; index += 1) {
    const pane = newPaneOfKind(kind);
    last = pane;
    commands.push({ type: "insert-pane", pane, parentId: pipe.id, index: start + index });
  }
  if (last) commands.push({ type: "focus-pane", paneId: last.id });
  commit(`insert-${kind} ×${amount}`, commands);
}

function switchScenario(next: ScenarioId): void {
  if (next === scenarioId) return;
  scenarioId = next;
  if (scenarioSelect && scenarioSelect.value !== scenarioId) scenarioSelect.value = scenarioId;
  try {
    window.localStorage.setItem(SCENARIO_STORAGE_KEY, scenarioId);
  } catch {
    // ignore storage errors
  }
  closeAllSurfaces();
  history.reset(scenarioSeed(scenarioId));
  handle.update(history.doc);
  lastCommand = `scenario · ${scenarioId}`;
  renderStatus();
  renderLayers();
  scheduleSave();
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.scrollToPane(paneId, "center");
  focusActivePane();
  notify(t("demo.notifications.scenarioLoaded", { scenario: scenarioId }), "info");
}

async function copyJson(): Promise<void> {
  const json = serialize(docForStorage());
  lastCommand = "copy-json";
  renderStatus();
  try {
    await navigator.clipboard.writeText(json);
    notify(t("demo.notifications.jsonCopied"), "info");
  } catch {
    openImportTab(json);
    notify(t("demo.notifications.clipboardBlocked"), "warn");
  }
}

function applyImport(rawInput: string): void {
  const raw = rawInput.trim();
  if (raw.length === 0) {
    notify(t("demo.notifications.nothingToImport"), "warn");
    return;
  }
  closeAllSurfaces();
  const { doc, errors } = deserialize(raw);
  history.reset(doc);
  handle.update(history.doc);
  lastCommand = errors.length > 0 ? `import · repaired ${errors.length} issue(s)` : "import";
  renderStatus();
  renderLayers();
  scheduleSave();
  importDraft = "";
  handle.openPipeSettings(null);
  focusActivePane();
  if (errors.length > 0) {
    notify(t("demo.notifications.importedWithIssues", { count: errors.length, first: errors[0] ?? "" }), "warn");
  } else {
    notify(t("demo.notifications.imported"), "info");
  }
}

// --- overlay layer --------------------------------------------------------

function toggleOverlay(): void {
  const doc = history.doc;
  if (!overlayExists(doc)) {
    notify(t("demo.notifications.noOverlay"), "warn");
    return;
  }
  const open = isOverlayOpen(doc);
  if (open) closeSurface(LAYER_OVERLAY);
  const styleChanged = history.apply({
    type: "set-layer-style",
    layerId: LAYER_OVERLAY,
    style: open ? { ...OVERLAY_HIDDEN } : { ...OVERLAY_SHOWN },
  });
  const focusChanged = history.apply({
    type: "focus-layer",
    layerId: open ? LAYER_WORKBENCH : LAYER_OVERLAY,
  });
  if (styleChanged || focusChanged) {
    afterChange(open ? "overlay · hide" : "overlay · show");
  } else {
    lastCommand = open ? "overlay · hide" : "overlay · show";
    refreshChrome();
  }
}

function focusLayer(layerId: LayerId): void {
  const layer = getLayer(history.doc, layerId);
  if (!layer) return;
  if (layer.detached) {
    const kind = surfaces.get(layerId)?.kind ?? "pop-out";
    notify(t("demo.notifications.layerDetached", { layer: layerId, kind }), "warn");
    return;
  }
  const focused = history.apply({ type: "focus-layer", layerId });
  if (!focused) return;
  lastCommand = `focus-layer ${layerId}`;
  handle.update(history.doc);
  renderStatus();
  renderLayers();
  scheduleSave();
  const pane = getLayer(history.doc, layerId)?.activePaneId;
  if (pane) handle.focusPane(pane);
}

function toggleLayersPanel(): void {
  layersEl.hidden = !layersEl.hidden;
  layersButton?.classList.toggle("is-on", !layersEl.hidden);
  layersButton?.setAttribute("aria-pressed", String(!layersEl.hidden));
}

// --- pop-out surfaces -----------------------------------------------------

function refreshChrome(): void {
  renderStatus();
  renderLayers();
  scheduleSave();
}

/** Apply a command coming from a pop-out surface; main stays the source of truth. */
function surfaceDispatch(command: LayoutCommand): void {
  const before = history.doc;
  if (!history.apply(command)) return;
  if (command.type === "set-layer-detached") {
    const record = surfaces.get(command.layerId);
    if (record) {
      record.detached = command.detached;
      if (command.detached) record.opened = true;
    }
  }
  // `focus-pane` activates its pane's layer, even when that layer is detached in
  // a pop-out. Keep the main window on a non-detached layer so it stays live.
  const activeId = history.doc.activeLayerId;
  const activeLayer = getLayer(history.doc, activeId);
  if (activeLayer?.detached && activeId !== before.activeLayerId) {
    const fallback = history.doc.layers.find((layer) => !layer.detached && layer.id !== activeId)?.id;
    if (fallback) history.apply({ type: "focus-layer", layerId: fallback });
  }
  handle.update(history.doc);
  lastCommand = describe(command);
  refreshChrome();
}

function uniquePopoutLayerId(doc: LayoutDoc): { layerId: LayerId; rootId: NodeId } {
  let suffix = 0;
  for (;;) {
    const layerId = suffix === 0 ? "popout" : `popout-${suffix}`;
    if (!doc.layers.some((layer) => layer.id === layerId)) {
      const rootId = `${layerId}-root`;
      if (!doc.nodes[rootId]) return { layerId, rootId };
    }
    suffix += 1;
  }
}

/** Root-level branch containing the active pane (a direct pane or a pipe). */
function popupTargetOf(doc: LayoutDoc): PopoutOrigin | null {
  const layer = activeLayerOf(doc);
  if (!layer) return null;
  const root = getPipe(doc, layer.rootId);
  if (!root || !layer.activePaneId) return null;
  let cursor: NodeId = layer.activePaneId;
  let pos = findNodePosition(doc, cursor);
  if (!pos) return null;
  while (pos.parentId !== root.id) {
    const parent = doc.nodes[pos.parentId];
    if (!parent || parent.kind !== "pipe") return null;
    const parentPos = findNodePosition(doc, parent.id);
    if (!parentPos) return null;
    cursor = parent.id;
    pos = parentPos;
  }
  const branch = doc.nodes[cursor];
  if (!branch) return null;
  const { layerId, rootId } = uniquePopoutLayerId(doc);
  return {
    layerId,
    layerRootId: rootId,
    sourceLayerId: layer.id,
    sourceRootId: root.id,
    sourceIndex: pos.index,
    branchId: branch.id,
    branchIsPipe: branch.kind === "pipe",
    branchSize: branch.size,
    activePaneId: layer.activePaneId,
  };
}

function restoreCommandsFor(doc: LayoutDoc, record: SurfaceRecord): LayoutCommand[] {
  const origin = record.popout;
  if (!origin) return [];
  const commands: LayoutCommand[] = [];
  const layerStill = getLayer(doc, origin.layerId) !== null;
  const branch = doc.nodes[origin.branchId];
  const branchPos = branch ? findNodePosition(doc, origin.branchId) : null;
  if (layerStill && branch && branchPos) {
    if (branch.kind === "pipe") {
      if (branchPos.parentId !== origin.sourceRootId || branchPos.index !== origin.sourceIndex) {
        commands.push({
          type: "move-pipe",
          pipeId: branch.id,
          parentId: origin.sourceRootId,
          index: origin.sourceIndex,
        });
      }
    } else if (branchPos.parentId !== origin.sourceRootId || branchPos.index !== origin.sourceIndex) {
      commands.push({
        type: "move-pane",
        paneId: branch.id,
        parentId: origin.sourceRootId,
        index: origin.sourceIndex,
      });
    }
    commands.push({
      type: "set-node-size",
      nodeId: branch.id,
      size: origin.branchSize ?? null,
    });
  }
  if (layerStill) commands.push({ type: "remove-layer", layerId: origin.layerId });
  if (getLayer(doc, origin.sourceLayerId)) {
    if (branch && doc.nodes[origin.activePaneId]?.kind === "pane") {
      commands.push({ type: "focus-pane", paneId: origin.activePaneId });
    }
    commands.push({ type: "focus-layer", layerId: origin.sourceLayerId });
  }
  return commands;
}

function restoredDoc(doc: LayoutDoc, record: SurfaceRecord): LayoutDoc {
  let next = doc;
  for (const command of restoreCommandsFor(doc, record)) {
    if (validateCommand(next, command) !== null) continue;
    const applied = applyCommand(next, command, DEMO_BOUNDS);
    if (applied !== next) next = applied;
  }
  return next;
}

/** Serialized/exported state never contains runtime pop-out carrier layers. */
function docForStorage(): LayoutDoc {
  const doc = history.doc;
  for (const record of surfaces.values()) {
    if (!record.popout) continue;
    return restoredDoc(doc, record);
  }
  return doc;
}

function restorePopoutRecord(layerId: LayerId, record: SurfaceRecord): void {
  surfaces.delete(layerId);
  const commands = restoreCommandsFor(history.doc, record);
  if (commands.length === 0) {
    refreshChrome();
    return;
  }
  const changed = history.applyBatch(commands, "pop-out · restore");
  if (!changed) {
    refreshChrome();
    return;
  }
  lastCommand = "pop-out · closed";
  handle.update(history.doc);
  refreshChrome();
  emitHistoryEvent();
  const restoredPane = activePaneIdOf(history.doc);
  if (restoredPane) handle.focusPane(restoredPane);
}

function handleSurfaceClosed(layerId: LayerId): void {
  const record = surfaces.get(layerId);
  if (!record) return;
  if (record.popout) {
    restorePopoutRecord(layerId, record);
    return;
  }
  surfaces.delete(layerId);
  if (record.kind !== "layer" && !record.opened) {
    notify(t("demo.notifications.popoutDidNotOpen", { kind: record.kind }), "warn");
  }
  refreshChrome();
}

function closeSurface(layerId: LayerId): void {
  const record = surfaces.get(layerId);
  if (!record) return;
  if (record.popout) {
    if (record.surface && !record.surface.closed) {
      // surface.close() dispatches set-layer-detached:false and calls onClose,
      // which runs restorePopoutRecord exactly once.
      record.surface.close();
    } else {
      restorePopoutRecord(layerId, record);
    }
    return;
  }
  surfaces.delete(layerId);
  if (record.surface && !record.surface.closed) record.surface.close();
  refreshChrome();
}

function closeAllSurfaces(): void {
  for (const layerId of [...surfaces.keys()]) closeSurface(layerId);
}

function popoutMountOptions() {
  return {
    renderPane: demoHooks.renderPane,
    renderPaneTitle: demoHooks.renderPaneTitle,
    renderPaneActions: demoHooks.renderPaneActions,
    paneClass: demoHooks.paneClass,
    paneTypes: paneTypeChoices,
    bounds: DEMO_BOUNDS,
    interactive: INTERACTION,
    i18n,
    theme: themeMode,
    density: densityMode,
    onAddPane: ({ pipeId }: { pipeId: NodeId }) => addPaneToPipe(pipeId),
    onPipeRenameRequest: (pipeId: NodeId) => renamePipe(pipeId),
  };
}

function openPopout(kind: SurfaceKind): void {
  const existing = [...surfaces.entries()].find(([, record]) => record.popout);
  if (existing) {
    const [existingLayerId, existingRecord] = existing;
    const sameLayerToggle = kind === "layer" && existingRecord.kind === "layer";
    closeSurface(existingLayerId);
    if (sameLayerToggle) return;
  }

  const origin = popupTargetOf(history.doc);
  if (!origin) {
    notify(t("demo.notifications.selectPane"), "warn");
    return;
  }
  const rootPipe: Pipe = {
    kind: "pipe",
    id: origin.layerRootId,
    flowAxis: "y",
    label: "popout",
    children: [],
  };
  const layer: Layer = {
    id: origin.layerId,
    rootId: origin.layerRootId,
    activePaneId: null,
    ...(kind === "layer" ? { style: { ...OVERLAY_SHOWN } } : {}),
  };
  const commands: LayoutCommand[] = [
    { type: "insert-layer", layer, nodes: { [origin.layerRootId]: rootPipe } },
    origin.branchIsPipe
      ? { type: "move-pipe", pipeId: origin.branchId, parentId: origin.layerRootId, index: 0 }
      : { type: "move-pane", paneId: origin.branchId, parentId: origin.layerRootId, index: 0 },
    { type: "set-node-size", nodeId: origin.branchId, size: "fill" },
    { type: "focus-pane", paneId: origin.activePaneId },
    ...(kind === "layer"
      ? []
      : [{ type: "focus-layer", layerId: origin.sourceLayerId } as LayoutCommand]),
  ];
  if (!history.applyBatch(commands, `pop-out ${kind}`)) {
    notify(t("demo.notifications.popoutFailed", { kind, message: "active branch not movable" }), "warn");
    return;
  }
  const record: SurfaceRecord = {
    kind,
    surface: null,
    detached: false,
    opened: kind === "layer",
    popout: origin,
  };
  surfaces.set(origin.layerId, record);
  handle.update(history.doc);
  lastCommand = `open-surface ${kind}`;

  if (kind === "layer") {
    refreshChrome();
    handle.focusPane(origin.activePaneId);
    return;
  }

  try {
    const surface = openSurface(handle, {
      layerId: origin.layerId,
      kind,
      dispatch: surfaceDispatch,
      ...(kind === "window" || kind === "tab"
        ? { url: new URL("popout.html", window.location.href).href }
        : {}),
      ...(kind === "window" ? { windowFeatures: "popup=yes,width=1040,height=720" } : {}),
      mount: popoutMountOptions(),
      onClose: () => handleSurfaceClosed(origin.layerId),
    });
    record.surface = surface;
    record.detached = Boolean(getLayer(history.doc, origin.layerId)?.detached);
    record.opened = record.detached;
    refreshChrome();
  } catch (error) {
    surfaces.delete(origin.layerId);
    restorePopoutRecord(origin.layerId, record);
    lastCommand = `open-surface ${kind} failed`;
    refreshChrome();
    notify(
      t("demo.notifications.popoutFailed", {
        kind,
        message: error instanceof Error ? error.message : String(error),
      }),
      "warn",
    );
  }
}

// --- toolbar wiring -------------------------------------------------------

interface ToolbarAction {
  id: string;
  label: string;
  hint: string;
  category: string;
  defaultKeys: string[];
  run: () => void;
  enabled?: () => boolean;
}

const actionKeys = (id: string): string[] => [...(DEFAULT_ACTION_KEYS[id] ?? [])];

const ACTIONS: readonly ToolbarAction[] = [
  {
    id: "add-pane",
    label: "Pane +",
    hint: "Insert a pane next to the active one",
    category: "Layout",
    defaultKeys: actionKeys("add-pane"),
    run: addPane,
  },
  {
    id: "add-pipe",
    label: "Pipe +",
    hint: "Insert a new scrolling pipe with a pane",
    category: "Layout",
    defaultKeys: actionKeys("add-pipe"),
    run: addPipe,
  },
  {
    id: "close-pane",
    label: "Pane −",
    hint: "Remove the active pane",
    category: "Layout",
    defaultKeys: actionKeys("close-pane"),
    run: closePane,
    enabled: () => activePaneIdOf(history.doc) !== null,
  },
  {
    id: "close-pipe",
    label: "Pipe −",
    hint: "Remove the pipe holding the active pane",
    category: "Layout",
    defaultKeys: actionKeys("close-pipe"),
    run: closePipe,
    enabled: () => removablePipeOf(history.doc) !== null,
  },
  {
    id: "undo",
    label: "↶",
    hint: "Undo the last structural edit (Ctrl/Cmd+Z)",
    category: "History",
    defaultKeys: actionKeys("undo"),
    run: undo,
    enabled: () => history.canUndo,
  },
  {
    id: "redo",
    label: "↷",
    hint: "Redo (Ctrl/Cmd+Shift+Z)",
    category: "History",
    defaultKeys: actionKeys("redo"),
    run: redo,
    enabled: () => history.canRedo,
  },
  {
    id: "history-pane",
    label: "History pane",
    hint: "Insert a live operation-history pane",
    category: "Panes",
    defaultKeys: actionKeys("history-pane"),
    run: addHistoryPane,
  },
  {
    id: "shell-pane",
    label: "JS shell pane",
    hint: "Insert a JS eval shell pane",
    category: "Panes",
    defaultKeys: actionKeys("shell-pane"),
    run: addShellPane,
  },
  { id: "reset", label: "Reset", hint: "Reset to the seed workbench", category: "Layout", defaultKeys: actionKeys("reset"), run: resetDemo },
  {
    id: "pipe-flow",
    label: "Flow: scroll",
    hint: "Toggle the active pipe between scroll and tabs (set-pipe-flow)",
    category: "Layout",
    defaultKeys: actionKeys("pipe-flow"),
    run: togglePipeFlow,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "group-meta",
    label: "Group: —",
    hint: "Cycle the active pipe's label + colour (set-pipe-meta)",
    category: "Layout",
    defaultKeys: actionKeys("group-meta"),
    run: cycleGroupMeta,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "copy",
    label: "Copy JSON",
    hint: "Copy serialize(doc) to the clipboard",
    category: "Layout",
    defaultKeys: actionKeys("copy"),
    run: () => void copyJson(),
  },
  {
    id: "import",
    label: "Import",
    hint: "Paste a layout doc and load it",
    category: "Layout",
    defaultKeys: actionKeys("import"),
    run: () => openImportTab(),
  },
  {
    id: "strip-cycle",
    label: "Strip",
    hint: "Cycle the active pipe's strip edge: bottom → top → left → right",
    category: "Layout",
    defaultKeys: actionKeys("strip-cycle"),
    run: cycleStripPosition,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "layer-prev",
    label: "Layer −",
    hint: "Focus the layer below (niri workspace up)",
    category: "View",
    defaultKeys: actionKeys("layer-prev"),
    run: () => focusRelativeLayer(-1),
  },
  {
    id: "layer-next",
    label: "Layer +",
    hint: "Focus the layer above (niri workspace down)",
    category: "View",
    defaultKeys: actionKeys("layer-next"),
    run: () => focusRelativeLayer(1),
  },
  {
    id: "overlay",
    label: "Overlay",
    hint: "Show/hide the overlay layer",
    category: "View",
    defaultKeys: actionKeys("overlay"),
    run: toggleOverlay,
  },
  {
    id: "layers",
    label: "Layers",
    hint: "Show the layer z stack (S)",
    category: "View",
    defaultKeys: actionKeys("layers"),
    run: toggleLayersPanel,
  },
  {
    id: "popout-layer",
    label: "Layer",
    hint: "Pop out: focus the overlay layer in this document",
    category: "Pop out",
    defaultKeys: actionKeys("popout-layer"),
    run: () => openPopout("layer"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "popout-pip",
    label: "PiP",
    hint: "Pop out: overlay layer in a Document Picture-in-Picture window",
    category: "Pop out",
    defaultKeys: actionKeys("popout-pip"),
    run: () => openPopout("pip"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "popout-window",
    label: "Window",
    hint: "Pop out: overlay layer in a separate window (BroadcastChannel bridge)",
    category: "Pop out",
    defaultKeys: actionKeys("popout-window"),
    run: () => openPopout("window"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "popout-tab",
    label: "Tab",
    hint: "Pop out: overlay layer in a browser tab (BroadcastChannel bridge)",
    category: "Pop out",
    defaultKeys: actionKeys("popout-tab"),
    run: () => openPopout("tab"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "theme",
    label: "Theme: Auto",
    hint: "Cycle theme: Auto (day/night by prefers-color-scheme) → Day ink → Night OLED → Warm eye-care",
    category: "View",
    defaultKeys: actionKeys("theme"),
    run: cycleTheme,
  },
  {
    id: "density",
    label: "Density: Auto",
    hint: "Cycle density (typography + spacing + controls): Auto → Compact → Default → Touch",
    category: "View",
    defaultKeys: actionKeys("density"),
    run: cycleDensity,
  },
  {
    id: "drag-preview",
    label: "Drag: title",
    hint: "Cycle drag preview: compact title chip ↔ whole pane/pipe DOM clone (G)",
    category: "View",
    defaultKeys: actionKeys("drag-preview"),
    run: cycleDragPreview,
  },
  {
    id: "shell-editor",
    label: "Editor: CodeMirror",
    hint: "Toggle shell editor for new JS shells: CodeMirror 6 when available ↔ plain native textarea fallback",
    category: "View",
    defaultKeys: actionKeys("shell-editor"),
    run: cycleShellEditor,
  },
  {
    id: "shortcuts",
    label: "Keys",
    hint: "Open the keyboard shortcut settings (Mod+/)",
    category: "Help",
    defaultKeys: actionKeys("shortcuts"),
    run: toggleShortcuts,
  },
  {
    id: "help",
    label: "Help",
    hint: "Show keyboard, pointer and model help (?)",
    category: "Help",
    defaultKeys: actionKeys("help"),
    run: toggleHelp,
  },
];

const editorKey = (id: keyof typeof EDITOR_KEYBINDINGS): string[] => [...EDITOR_KEYBINDINGS[id]];

const EDITOR_SHORTCUTS: readonly ShortcutDefinition[] = [
  {
    id: "cm-run",
    title: "Run CodeMirror code",
    category: "CodeMirror",
    defaultKeys: editorKey("cm-run"),
    hint: "Run the JS shell code from the CodeMirror editor",
  },
  {
    id: "cm-delete-line",
    title: "Delete current line",
    category: "CodeMirror",
    defaultKeys: editorKey("cm-delete-line"),
    hint: "Delete the cursor's line including its newline in CodeMirror",
  },
  {
    id: "cm-complete",
    title: "Show completions",
    category: "CodeMirror",
    defaultKeys: editorKey("cm-complete"),
    hint: "Open the CodeMirror autocomplete list at the cursor",
  },
];

const shortcutDefinitions: ShortcutDefinition[] = [
  ...ACTIONS.map((action) => ({
    id: action.id,
    title: action.label === "↶" ? "Undo" : action.label === "↷" ? "Redo" : action.label,
    category: action.category,
    defaultKeys: action.defaultKeys,
    hint: action.hint,
  })),
  ...EDITOR_SHORTCUTS,
];

const shortcuts = createShortcutManager(shortcutDefinitions);

function currentEditorKeybindings(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const id of Object.keys(EDITOR_KEYBINDINGS)) {
    out[id] = [...(shortcuts.get(id)?.keys ?? [])];
  }
  return out;
}

const actionById = new Map<string, ToolbarAction>(ACTIONS.map((action) => [action.id, action]));
const actionButtons = new Map<string, HTMLButtonElement>();
let flowButton: HTMLButtonElement | null = null;
let layersButton: HTMLButtonElement | null = null;
let sizeSelect: HTMLSelectElement | null = null;

function addDivider(): void {
  const divider = document.createElement("span");
  divider.className = "divider";
  divider.setAttribute("aria-hidden", "true");
  actionsEl.append(divider);
}

function addToolLabel(text: string): void {
  const label = document.createElement("span");
  label.className = "tool-label";
  label.textContent = text;
  actionsEl.append(label);
}

function addButton(id: string): HTMLButtonElement {
  const action = actionById.get(id);
  if (!action) throw new Error(`demo: unknown toolbar action ${id}`);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.dataset.action = action.id;
  button.title = actionHint(action);
  button.textContent = actionLabel(action);
  button.addEventListener("click", () => action.run());
  actionsEl.append(button);
  actionButtons.set(action.id, button);
  return button;
}

function actionLabel(action: ToolbarAction): string {
  return tx(`demo.toolbar.actions.${action.id}.label`, action.label);
}

function actionHint(action: ToolbarAction): string {
  return tx(`demo.toolbar.actions.${action.id}.hint`, action.hint);
}

function actionCategory(action: ToolbarAction): string {
  return tx(`demo.toolbar.actions.${action.id}.category`, action.category);
}

let addKindSelect: HTMLSelectElement | null = null;
let addCountInput: HTMLInputElement | null = null;

function addManyPanesControl(): void {
  const field = document.createElement("label");
  field.className = "size-field add-panes-field";
  field.title = t("demo.toolbar.addPanes.title");
  const kindSelect = document.createElement("select");
  kindSelect.id = "add-kind-select";
  kindSelect.setAttribute("aria-label", t("demo.toolbar.addPanes.kindAria"));
  for (const kind of ALL_PANE_KINDS) {
    const option = document.createElement("option");
    option.value = kind;
    option.textContent = tx(`demo.panes.kinds.${kind}.label`, kind);
    kindSelect.append(option);
  }
  kindSelect.value = "iframe";
  const countInput = document.createElement("input");
  countInput.id = "add-count-input";
  countInput.type = "number";
  countInput.min = "1";
  countInput.max = "500";
  countInput.step = "1";
  countInput.value = "1";
  countInput.inputMode = "numeric";
  countInput.setAttribute("aria-label", t("demo.toolbar.addPanes.countAria"));
  const add = document.createElement("button");
  add.type = "button";
  add.id = "add-count-button";
  add.className = "btn add-panes-button";
  add.textContent = "+";
  add.title = t("demo.toolbar.addPanes.buttonTitle");
  add.setAttribute("aria-label", t("demo.toolbar.addPanes.buttonAria"));
  add.addEventListener("click", () => {
    if (!addKindSelect || !addCountInput) return;
    const kind = addKindSelect.value as PaneKind;
    if (!ALL_PANE_KINDS.includes(kind)) return;
    const raw = Number(addCountInput.value);
    addManyPanesOfKind(kind, Number.isFinite(raw) ? raw : 1);
  });
  field.append(kindSelect, countInput, add);
  actionsEl.append(field);
  addKindSelect = kindSelect;
  addCountInput = countInput;
}

function buildToolbar(): void {
  const scenarioField = document.createElement("label");
  scenarioField.className = "size-field scenario-field";
  const scenarioCaption = document.createElement("span");
  scenarioCaption.textContent = t("demo.toolbar.scenario.caption");
  scenarioCaptionEl = scenarioCaption;
  scenarioField.title = t("demo.toolbar.scenario.title");
  const scenarioEl = document.createElement("select");
  scenarioEl.id = "scenario-select";
  scenarioEl.setAttribute("aria-label", t("demo.toolbar.scenario.ariaLabel"));
  for (const scenario of SCENARIOS) {
    const option = document.createElement("option");
    option.value = scenario.id;
    option.textContent = tx(`demo.scenarios.${scenario.id}.label`, scenario.id);
    scenarioEl.append(option);
  }
  scenarioEl.value = scenarioId;
  scenarioEl.addEventListener("change", () => {
    if (isScenarioId(scenarioEl.value)) switchScenario(scenarioEl.value);
  });
  scenarioField.append(scenarioCaption, scenarioEl);
  actionsEl.append(scenarioField);
  scenarioSelect = scenarioEl;

  const localeField = document.createElement("label");
  localeField.className = "size-field locale-field";
  localeField.title = t("demo.toolbar.language.title");
  const localeCaption = document.createElement("span");
  localeCaption.textContent = t("demo.toolbar.language.caption");
  localeCaptionEl = localeCaption;
  const localeEl = document.createElement("select");
  localeEl.id = "locale-select";
  localeEl.setAttribute("aria-label", t("demo.toolbar.language.ariaLabel"));
  for (const code of APP_LOCALES) {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = t(`demo.locales.${code}`);
    localeEl.append(option);
  }
  localeEl.value = appLocale;
  localeEl.addEventListener("change", () => {
    if (isAppLocale(localeEl.value)) setAppLocale(localeEl.value);
  });
  localeField.append(localeCaption, localeEl);
  actionsEl.append(localeField);
  localeSelect = localeEl;

  addButton("undo");
  addButton("redo");
  addButton("reset");
  addButton("pipe-flow");

  const field = document.createElement("label");
  field.className = "size-field";
  field.title = t("demo.toolbar.size.title");
  const caption = document.createElement("span");
  caption.textContent = t("demo.toolbar.size.caption");
  const select = document.createElement("select");
  select.id = "size-select";
  select.setAttribute("aria-label", t("demo.toolbar.size.ariaLabel"));
  for (const value of ["fit", "fill", "420", "240"]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
  const custom = document.createElement("option");
  custom.value = "";
  custom.textContent = t("demo.toolbar.size.auto");
  select.append(custom);
  select.addEventListener("change", () => {
    if (select.value === "") return;
    setNodeSize(select.value);
  });
  field.append(caption, select);
  actionsEl.append(field);
  sizeSelect = select;

  addDivider();
  addButton("drag-preview");
  addButton("shell-editor");
  addDivider();
  addManyPanesControl();
  addDivider();
  addButton("copy");
  addDivider();
  themeButton = addButton("theme");
  densityButton = addButton("density");
  addDivider();
  addToolLabel(t("demo.toolbar.popOutLabel"));
  addButton("popout-layer");
  addButton("popout-pip");
  addButton("popout-window");
  addButton("popout-tab");

  flowButton = actionButtons.get("pipe-flow") ?? null;
  dragPreviewButton = actionButtons.get("drag-preview") ?? null;
  shellEditorButton = actionButtons.get("shell-editor") ?? null;
  applyDragPreviewButton();
  applyShellEditorButton();
}

// --- layers panel ---------------------------------------------------------

function renderLayers(): void {
  const doc = history.doc;
  layerListEl.replaceChildren();
  doc.layers.forEach((layer, index) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "layer-row";
    row.dataset.layerId = layer.id;
    const active = layer.id === doc.activeLayerId && !layer.detached;
    row.classList.toggle("is-active", active);
    row.setAttribute("aria-pressed", active ? "true" : "false");

    const z = document.createElement("span");
    z.className = "layer-z";
    z.textContent = `z${index + 1}`;

    const name = document.createElement("span");
    name.className = "layer-name";
    name.textContent = layer.id;

    const state = document.createElement("span");
    state.className = "layer-state";
    const hiddenByStyle = (layer.style?.opacity ?? "1") === "0";
    state.textContent = layer.detached
      ? t("demo.layers.state.detached", {
          kind: surfaces.get(layer.id)?.kind ?? t("demo.layers.state.popoutFallback"),
        })
      : active
        ? t("demo.layers.state.active")
        : hiddenByStyle
          ? t("demo.layers.state.hidden")
          : t("demo.layers.state.inert");

    row.append(z, name, state);
    row.addEventListener("click", () => focusLayer(layer.id));
    layerListEl.append(row);
  });

  const open = isOverlayOpen(doc);
  overlayToggleEl.textContent = open ? t("demo.layers.toggle.hide") : t("demo.layers.toggle.show");
  overlayToggleEl.title = t("demo.layers.toggle.title");
  overlayToggleEl.setAttribute("aria-pressed", open ? "true" : "false");
  overlayToggleEl.classList.toggle("btn-primary", open);
  overlayToggleEl.disabled = !overlayExists(doc);
  layersButton?.classList.toggle("is-on", !layersEl.hidden);
}

// --- status bar -----------------------------------------------------------

function pipeExtentSummary(doc: LayoutDoc): string {
  const layer = activeLayerOf(doc);
  if (!layer) return "—";
  const layerGeometry = handle.geometry.layerById.get(layer.id);
  if (!layerGeometry) return "—";
  const widths = layerGeometry.root.children.map((child) =>
    Math.round(nodeExtent(handle.geometry, child.id) ?? 0),
  );
  return widths.length > 0 ? widths.join("·") : t("demo.status.empty");
}

function renderStatus(): void {
  const doc = history.doc;
  statusPanesEl.textContent = String(paneCount(doc));
  statusPipesEl.textContent = String(countPipes(doc));
  statusLayersEl.textContent = String(doc.layers.length);
  const activeRoot = rootPipeOf(doc);
  emptyHintEl.hidden = !activeRoot || activeRoot.children.length > 0;

  const layer = activeLayerOf(doc);
  const pane = activePaneOf(doc);
  statusActiveEl.textContent = layer
    ? `${layer.id} · ${pane ? (pane.title ?? pane.id) : t("demo.status.noPane")}`
    : t("demo.status.noLayer");
  statusCommandEl.textContent = lastCommand;
  statusCommandEl.title = lastCommand;

  for (const action of ACTIONS) {
    if (!action.enabled) continue;
    const button = actionButtons.get(action.id);
    if (button) button.disabled = !action.enabled();
  }

  const activePipe = activePipeOf(doc);
  if (flowButton) {
    const flow = activePipe ? resolvePipeTraits(doc, activePipe.id).flow : "scroll";
    flowButton.textContent = tx(`demo.toolbar.actions.pipe-flow.flow.${flow}`, `Flow: ${flow}`);
    flowButton.classList.toggle("is-on", flow === "tabs");
    flowButton.disabled = activePipe === null;
  }

  applyDragPreviewButton();
  applyShellEditorButton();

  if (sizeSelect) {
    const target = sizeTargetOf(doc);
    const node = target ? getNode(doc, target) : null;
    const size = node?.size;
    const value = typeof size === "number" ? String(size) : (size ?? "");
    sizeSelect.value = ["fit", "fill", "420", "240"].includes(value) ? value : "";
    sizeSelect.disabled = target === null;
  }

  renderGeometry();
}

/** Viewport, root-child extents, native scroll offset and active surface kind. */
function renderGeometry(): void {
  if (!handle) return;
  const doc = history.doc;
  const layer = activeLayerOf(doc);
  if (!layer) {
    statusGeometryEl.textContent = "—";
    return;
  }
  const layerGeometry = handle.geometry.layerById.get(layer.id);
  const root = getPipe(doc, layer.rootId);
  const options = handle.options;
  const offsets = handle.scrollOffsets();
  const rootOffset = root ? offsets[root.id] : undefined;
  const scroll = Math.round(rootOffset?.left ?? rootOffset?.top ?? 0);
  const maxScroll = layerGeometry
    ? Math.max(
        0,
        Math.round(
          (layerGeometry.root.flowAxis === "y"
            ? layerGeometry.root.contentHeight - layerGeometry.root.height
            : layerGeometry.root.contentWidth - layerGeometry.root.width),
        ),
      )
    : 0;
  const viewport = `${Math.round(options.viewportWidth)}×${Math.round(options.viewportHeight)}`;
  statusGeometryEl.textContent = t("demo.status.geometry", {
    viewport,
    pipes: pipeExtentSummary(doc),
    scroll,
    maxScroll,
    surface: surfaceKindSummary(),
  });
  statusGeometryEl.title = JSON.stringify(offsets, null, 0);
}

// --- fps meter ------------------------------------------------------------

const frameTimes: number[] = [];
let lastFrameTime = performance.now();
let framesSinceRender = 0;
let lastScrollAt = 0;

function isGesturing(): boolean {
  if (layoutEl.classList.contains("is-dragging") || layoutEl.classList.contains("is-resizing")) return true;
  return performance.now() - lastScrollAt < 400;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[index] ?? 0;
}

function renderFps(): void {
  if (frameTimes.length === 0) return;
  const p50 = percentile(frameTimes, 0.5);
  const p95 = percentile(frameTimes, 0.95);
  const fps = p50 > 0 ? Math.round(1000 / p50) : 0;
  statusFpsEl.textContent = t("demo.status.fps", {
    fps: Math.min(999, fps),
    p50: p50.toFixed(1),
    p95: p95.toFixed(1),
  });
  statusFpsEl.classList.toggle("is-hot", isGesturing());
}

function frameLoop(now: number): void {
  const delta = now - lastFrameTime;
  lastFrameTime = now;
  if (delta > 0 && delta < 2000) {
    frameTimes.push(delta);
    if (frameTimes.length > 60) frameTimes.shift();
  }
  framesSinceRender += 1;
  if (framesSinceRender >= 12) {
    framesSinceRender = 0;
    renderFps();
  }
  window.requestAnimationFrame(frameLoop);
}

// --- persistence ----------------------------------------------------------

let saveTimer: number | null = null;

function scheduleSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, SAVE_DEBOUNCE_MS);
}

function flushSave(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, serialize(docForStorage()));
  } catch {
    // Storage can be disabled or full; the demo keeps working in memory.
  }
}

// --- chip (warning / info) ------------------------------------------------

let chipTimer: number | null = null;

function notify(message: string, kind: "info" | "warn"): void {
  chipTextEl.textContent = message;
  chipEl.dataset.kind = kind;
  chipEl.hidden = false;
  if (chipTimer !== null) window.clearTimeout(chipTimer);
  chipTimer = window.setTimeout(hideChip, kind === "warn" ? 12000 : 4000);
}

function hideChip(): void {
  if (chipTimer !== null) {
    window.clearTimeout(chipTimer);
    chipTimer = null;
  }
  chipEl.hidden = true;
}

// --- overlays -------------------------------------------------------------

let openOverlay: HTMLElement | null = null;

function openSheet(element: HTMLElement): void {
  closeSheet(openOverlay);
  openOverlay = element;
  element.hidden = false;
  helpCloseEl.focus();
}

function closeSheet(element: HTMLElement | null): void {
  if (!element) return;
  element.hidden = true;
  if (openOverlay === element) openOverlay = null;
}

function toggleHelp(): void {
  if (!helpEl.hidden) {
    closeSheet(helpEl);
    focusActivePane();
    return;
  }
  openSheet(helpEl);
}

function openRootSettingsTab(tabId: string): void {
  const root = rootPipeOf(history.doc);
  if (!root) return;
  handle.openPipeSettings(root.id, tabId);
}

function openImportTab(draft?: string): void {
  if (draft !== undefined) importDraft = draft;
  openRootSettingsTab("import");
}

function renderImportPanel(slot: HTMLElement): () => void {
  const wrap = div("settings-tab-panel import-panel");
  const note = document.createElement("p");
  note.className = "muted";
  note.innerHTML = t("demo.importSheet.note");
  const textarea = document.createElement("textarea");
  textarea.id = "import-text";
  textarea.className = "import-text";
  textarea.spellcheck = false;
  textarea.placeholder =
    `{"version":"${LAYOUT_VERSION}","layers":[{"id":"workbench","rootId":"root","activePaneId":null}],"nodes":{"root":{"kind":"pipe","id":"root","flowAxis":"x","children":[]}},"activeLayerId":"workbench"}`;
  textarea.value = importDraft;
  const actions = div("sheet-actions");
  const apply = document.createElement("button");
  apply.type = "button";
  apply.id = "import-apply";
  apply.className = "btn btn-primary";
  apply.textContent = t("demo.importSheet.apply");
  const fill = document.createElement("button");
  fill.type = "button";
  fill.id = "import-fill";
  fill.className = "btn";
  fill.textContent = t("demo.importSheet.fill");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.id = "import-cancel";
  cancel.className = "btn";
  cancel.textContent = t("demo.importSheet.cancel");
  actions.append(apply, fill, cancel);
  wrap.append(note, textarea, actions);
  slot.replaceChildren(wrap);
  const onInput = (): void => {
    importDraft = textarea.value;
  };
  textarea.addEventListener("input", onInput);
  const onApply = (): void => applyImport(textarea.value);
  const onFill = (): void => {
    textarea.value = serialize(docForStorage());
    importDraft = textarea.value;
  };
  const onCancel = (): void => {
    handle.openPipeSettings(null);
    focusActivePane();
  };
  apply.addEventListener("click", onApply);
  fill.addEventListener("click", onFill);
  cancel.addEventListener("click", onCancel);
  requestAnimationFrame(() => {
    const activeImport = document.querySelector(
      '[data-settings-embed-tab="import"].is-active',
    );
    if (activeImport && document.body.contains(textarea)) {
      textarea.focus();
      textarea.select();
    }
  });
  return () => {
    textarea.removeEventListener("input", onInput);
    apply.removeEventListener("click", onApply);
    fill.removeEventListener("click", onFill);
    cancel.removeEventListener("click", onCancel);
  };
}

// --- JS shell state + optional lazy CodeMirror 6 editor -------------------

const shellStateStore = createMemoryShellStateStore();
const loadCodeMirrorEditor: ShellEditorLoader = async (options) => {
  const { createCodeMirrorEditor } = await import("@niri-layout/shell-codemirror");
  return createCodeMirrorEditor({
    ...options,
    keybindings: () => currentEditorKeybindings(),
  });
};

// --- pane rendering -------------------------------------------------------

const demoShellHost: ShellHost = {
  kinds: ALL_PANE_KINDS,
  actions: ACTIONS.map((action) => action.id),
  addPane: (targetKind, options) =>
    insertNewPane({
      ...(targetKind !== undefined ? { kind: targetKind } : {}),
      ...(options?.pipeId !== undefined ? { targetPipeId: options.pipeId } : {}),
      options: options ?? {},
    }),
  addPipe: (targetKind, options) => addPipeOfKind(targetKind, options ?? {}),
  runAction: (actionId) => {
    const action = actionById.get(actionId);
    if (!action) throw new Error(`unknown action "${actionId}"`);
    if (action.enabled && !action.enabled()) return false;
    action.run();
    return true;
  },
  closeAll: closeAllRoot,
};

const demoHooks = createDemoPaneHooks({
  i18n,
  shellStore: shellStateStore,
  shellHost: demoShellHost,
  loadEditor: loadCodeMirrorEditor,
  shouldLoadEditor: () => shellEditorMode === "auto",
  renderHistory: (pane, slot) =>
    renderHistoryPane(pane, slot, {
      history,
      describe,
      undo: () => undo(),
      redo: () => redo(),
      undoTo: jumpHistoryTo,
      t,
    }),
  closePane: (paneId) => {
    commit(`remove-pane ${paneId}`, [{ type: "remove-pane", paneId }]);
  },
});

// --- mount ----------------------------------------------------------------

buildToolbar();
refreshI18nChrome();
layersEl.hidden = true;

handle = mountLayout(layoutEl, {
  doc: history.doc,
  bounds: DEMO_BOUNDS,
  i18n,
  interactive: INTERACTION,
  theme: themeMode,
  onThemeChange(theme, mode) {
    applyDocumentTheme(theme, mode);
  },
  density: densityMode,
  onDensityChange(density, mode) {
    applyDocumentDensity(density, mode);
  },
  onCommand: onLayoutCommand,
  onFocus() {
    renderStatus();
    renderLayers();
    scheduleSave();
  },
  onAddPane({ pipeId }) {
    addPaneToPipe(pipeId);
  },
  onPipeRenameRequest(pipeId) {
    renamePipe(pipeId);
  },
  pipeSettingsTabs(_pipe, _context) {
    return [
      {
        id: "keys",
        label: t("demo.settingsTabs.keys.label"),
        render: (slot) => renderShortcutsPanel(slot),
      },
      {
        id: "import",
        label: t("demo.settingsTabs.import.label"),
        render: (slot) => renderImportPanel(slot),
      },
    ];
  },
  renderPipeSettingsActions(pipe, slot, context) {
    if (!context.root) return;
    const addHostButton = (
      action: string,
      label: string,
      title: string,
      onClick: () => void,
    ): HTMLButtonElement => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nl-pipe-settings-btn nl-pipe-settings-host-btn";
      button.dataset.hostSettingsAction = action;
      button.textContent = label;
      button.title = title;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        onClick();
      });
      slot.appendChild(button);
      return button;
    };
    const layersBtn = addHostButton(
      "layers",
      t("demo.hostSettingsActions.layers.label"),
      t("demo.hostSettingsActions.layers.title"),
      toggleLayersPanel,
    );
    layersButton = layersBtn;
    layersBtn.classList.toggle("is-on", !layersEl.hidden);
    layersBtn.setAttribute("aria-pressed", String(!layersEl.hidden));
    void pipe;
    return () => {
      if (layersButton === layersBtn) layersButton = null;
    };
  },
  renderPane: demoHooks.renderPane,
  renderPaneTitle: demoHooks.renderPaneTitle,
  renderPaneActions: demoHooks.renderPaneActions,
  paneClass: demoHooks.paneClass,
  paneTypes: paneTypeChoices,
  paneExclusive: (pane) => paneKindOf(pane) === "iframe",
});

handle.onUpdate(() => emitHistoryEvent());
applyDragPreviewButton();
applyShellEditorButton();

// Host layers panel lives at the top of the niri layout root (above every layer)
// rather than as a sibling overlay outside the renderer.
layoutEl.appendChild(layersEl);

// NO PANES: clicking empty layout space adds a pane immediately.
layoutEl.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  const doc = history.doc;
  const layer = activeLayerOf(doc);
  const root = layer ? getPipe(doc, layer.rootId) : null;
  if (!root || root.children.length > 0) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(
      "#layers, .nl-pipe-settings, [data-settings-tab], [data-settings-action], .nl-pipe-strip-add, .nl-pipe-strip-tab, button, a, input, select, textarea, [contenteditable], [data-no-drag]",
    )
  ) {
    return;
  }
  event.preventDefault();
  handle.openPipeSettings(null);
  addPane();
});

layerListEl.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const row = target.closest<HTMLElement>(".layer-row");
  if (!row?.dataset.layerId) return;
  focusLayer(row.dataset.layerId);
});
overlayToggleEl.addEventListener("click", toggleOverlay);

layoutEl.addEventListener(
  "scroll",
  () => {
    lastScrollAt = performance.now();
  },
  { passive: true, capture: true },
);

window.addEventListener("resize", () => {
  window.requestAnimationFrame(renderGeometry);
});

// --- wiring ---------------------------------------------------------------

helpButton.addEventListener("click", toggleHelp);
helpCloseEl.addEventListener("click", () => closeSheet(helpEl));
chipDismissEl.addEventListener("click", hideChip);
helpEl.addEventListener("pointerdown", (event) => {
  if (event.target === helpEl) closeSheet(helpEl);
});

// --- shortcuts sheet ------------------------------------------------------

let recordingShortcut: string | null = null;

function renderShortcutsPanel(slot: HTMLElement): () => void {
  const wrap = div("settings-tab-panel shortcuts-panel");
  const toolbar = div("shortcuts-toolbar");
  const search = document.createElement("input");
  search.id = "shortcuts-search";
  search.className = "shortcuts-search";
  search.type = "search";
  search.spellcheck = false;
  search.placeholder = t("demo.shortcuts.search.placeholder");
  search.setAttribute("aria-label", t("demo.shortcuts.search.ariaLabel"));
  const reset = document.createElement("button");
  reset.type = "button";
  reset.id = "shortcuts-reset";
  reset.className = "btn";
  reset.textContent = t("demo.shortcuts.reset");
  toolbar.append(search, reset);
  const note = div("muted shortcuts-note", t("demo.shortcuts.note"));
  const list = document.createElement("div");
  list.id = "shortcuts-list";
  list.className = "shortcuts-list";
  list.setAttribute("role", "list");
  wrap.append(toolbar, note, list);
  slot.replaceChildren(wrap);
  shortcutsListEl = list;
  shortcutsSearchEl = search;
  recordingShortcut = null;
  const onSearch = (): void => renderShortcuts();
  const onReset = (): void => {
    shortcuts.reset();
    renderShortcuts();
  };
  search.addEventListener("input", onSearch);
  reset.addEventListener("click", onReset);
  renderShortcuts();
  return () => {
    if (shortcutsListEl === list) shortcutsListEl = null;
    if (shortcutsSearchEl === search) shortcutsSearchEl = null;
    recordingShortcut = null;
  };
}

function toggleShortcuts(): void {
  const root = rootPipeOf(history.doc);
  if (!root) return;
  if (handle.pipeSettings === root.id) {
    handle.openPipeSettings(null);
    focusActivePane();
    return;
  }
  handle.openPipeSettings(root.id, "keys");
}

function localizedShortcut(record: { id: string; title: string; category: string; hint?: string }): {
  title: string;
  category: string;
  hint: string;
} {
  const action = actionById.get(record.id);
  if (!action) {
    if (record.id.startsWith("cm-")) {
      return {
        title: tx(`demo.shortcuts.editor.${record.id}.title`, record.title),
        category: tx("demo.shortcuts.categories.codeMirror", record.category),
        hint: tx(`demo.shortcuts.editor.${record.id}.hint`, record.hint ?? ""),
      };
    }
    return { title: record.title, category: record.category, hint: record.hint ?? "" };
  }
  const title =
    record.id === "undo" || record.id === "redo"
      ? tx(`demo.shortcuts.titles.${record.id}`, record.title)
      : actionLabel(action);
  return { title, category: actionCategory(action), hint: actionHint(action) };
}

function renderShortcuts(): void {
  if (!shortcutsListEl || !shortcutsSearchEl) return;
  const query = shortcutsSearchEl.value.trim().toLowerCase();
  const conflictMap = new Map<string, string[]>();
  for (const conflict of shortcuts.conflicts()) conflictMap.set(conflict.combo, conflict.actionIds);
  const records = shortcuts.all().filter((record) => {
    if (recordingShortcut && record.id === recordingShortcut) return true;
    if (!query) return true;
    const localized = localizedShortcut(record);
    return `${localized.category} ${localized.title} ${localized.hint} ${record.keys.join(" ")}`
      .toLowerCase()
      .includes(query);
  });
  shortcutsListEl.replaceChildren();
  if (records.length === 0) {
    shortcutsListEl.appendChild(div("shortcut-empty", t("demo.shortcuts.empty")));
    return;
  }
  for (const record of records) {
    const localized = localizedShortcut(record);
    const row = document.createElement("div");
    row.className = "shortcut-row";
    row.dataset.shortcutId = record.id;
    const command = document.createElement("div");
    command.className = "shortcut-command";
    const category = document.createElement("span");
    category.className = "shortcut-category";
    category.textContent = localized.category;
    const title = document.createElement("span");
    title.className = "shortcut-title";
    title.textContent = localized.title;
    const hint = document.createElement("span");
    hint.className = "shortcut-hint";
    hint.textContent = localized.hint;
    command.append(category, title, hint);

    const keysWrap = document.createElement("div");
    keysWrap.className = "shortcut-keys";
    const keyButton = document.createElement("button");
    keyButton.type = "button";
    keyButton.className = "shortcut-key-btn" + (recordingShortcut === record.id ? " is-recording" : "");
    keyButton.title = t("demo.shortcuts.key.title");
    keyButton.dataset.shortcutRecord = record.id;
    if (recordingShortcut === record.id) {
      keyButton.textContent = t("demo.shortcuts.key.recording");
    } else if (record.keys.length === 0) {
      keyButton.textContent = t("demo.shortcuts.key.unassigned");
    } else {
      keyButton.replaceChildren();
      for (const combo of record.keys) {
        const kbd = document.createElement("kbd");
        kbd.textContent = formatCombo(combo).join("+");
        keyButton.appendChild(kbd);
      }
    }
    keyButton.addEventListener("click", () => {
      recordingShortcut = recordingShortcut === record.id ? null : record.id;
      renderShortcuts();
    });
    keysWrap.appendChild(keyButton);
    const conflict = record.keys
      .map((combo) => conflictMap.get(combo))
      .find((ids): ids is string[] => Array.isArray(ids) && ids.length > 1);
    if (conflict) {
      const badge = document.createElement("span");
      badge.className = "shortcut-conflict";
      badge.textContent = t("demo.shortcuts.conflict", { names: conflict.join(", ") });
      keysWrap.appendChild(badge);
    }
    if (record.keys.length > 0) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "shortcut-clear";
      clear.textContent = "×";
      clear.title = t("demo.shortcuts.clearTitle");
      clear.addEventListener("click", () => {
        shortcuts.setKeys(record.id, []);
        renderShortcuts();
      });
      keysWrap.appendChild(clear);
    }
    row.append(command, keysWrap);
    shortcutsListEl.appendChild(row);
  }
}

function div(className: string, text?: string): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

window.addEventListener(
  "keydown",
  (event) => {
    if (!recordingShortcut) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      recordingShortcut = null;
      renderShortcuts();
      return;
    }
    if (event.key === "Backspace" && (event.ctrlKey || event.metaKey)) {
      shortcuts.setKeys(recordingShortcut, []);
      recordingShortcut = null;
      renderShortcuts();
      return;
    }
    const combo = comboFromEvent(event);
    if (!combo || combo === "Mod" || combo === "Alt" || combo === "Shift") return;
    shortcuts.setKeys(recordingShortcut, [combo]);
    recordingShortcut = null;
    renderShortcuts();
  },
  true,
);

window.addEventListener("keydown", (event) => {
  const target = event.target;
  const typing =
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [contenteditable='true']") !== null;

  if (event.key === "Escape") {
    if (openOverlay) {
      closeSheet(openOverlay);
      focusActivePane();
      event.preventDefault();
    } else if (handle && handle.pipeSettings !== null) {
      handle.openPipeSettings(null);
      focusActivePane();
      event.preventDefault();
    }
    return;
  }
  if (typing) return;
  // Keep browser Back/Forward off the demo while Alt is the layout Mod.
  if (event.altKey && !event.metaKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
  }

  // Exclusive panes own raw input (e.g. iframe games); let their own handlers
  // see the keyboard event instead of firing layout/demo shortcuts.
  const activePane = activePaneOf(history.doc);
  if (activePane && paneKindOf(activePane) === "iframe") return;
  const actionId = shortcuts.match(event);
  if (!actionId) return;
  const action = actionById.get(actionId);
  if (!action) return;
  if (action.enabled && !action.enabled()) return;
  event.preventDefault();
  action.run();
});

window.addEventListener("pagehide", flushSave);

// --- test hook ------------------------------------------------------------

declare global {
  interface Window {
    __niriDemo: {
      handle: LayoutHandle;
      history: LayoutHistory;
      doc(): LayoutDoc;
      serialize(): string;
      surface(): string;
      scenario(): string;
    };
  }
}

window.__niriDemo = {
  handle,
  history,
  doc: () => history.doc,
  serialize: () => serialize(docForStorage()),
  surface: () => surfaceKindSummary(),
  scenario: () => scenarioId,
};

// --- first paint ----------------------------------------------------------

renderStatus();
renderLayers();
if (bootState.errors.length > 0) {
  notify(t("demo.notifications.restoredWithIssues", { count: bootState.errors.length, first: bootState.errors[0] ?? "" }), "warn");
}
const bootPane = activePaneIdOf(history.doc);
if (bootState.restored && bootPane) {
  handle.scrollToPane(bootPane, "nearest");
}
window.requestAnimationFrame(frameLoop);
scheduleSave();
