/**
 * Demo app (v3 model): window shell, toolbar, layers panel, status bar,
 * persistence, fps meter, pop-out surfaces and the mock code-graph workbench.
 *
 * The renderer owns layout; this file owns *decisions*. Every mutation is a
 * `LayoutCommand` applied to an immutable doc by `createHistory`, then pushed
 * into the DOM adapter with `handle.update()`.
 */
import {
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
  DEMO_BOUNDS,
  LAYER_OVERLAY,
  LAYER_WORKBENCH,
  OVERLAY_HIDDEN,
  OVERLAY_SHOWN,
  STORAGE_KEY,
  makePane,
  nextPane,
  paneClassOf,
  paneKindOf,
  renderPaneContent,
  seedDoc,
  type PaneKind,
} from "./layoutDoc.ts";
import {
  createMemoryShellStateStore,
  mountShellPane,
  type ShellEditorLoader,
} from "@niri-layout/shell-web";
import { DEMO_HISTORY_EVENT, renderHistoryPane } from "./extraPanes.ts";
import {
  comboFromEvent,
  createShortcutManager,
  formatCombo,
  type ShortcutDefinition,
} from "./shortcuts.ts";

const SAVE_DEBOUNCE_MS = 200;
const THEME_STORAGE_KEY = "niri-layout-demo/theme";
const THEME_ORDER: readonly ThemeMode[] = ["auto", "day", "night", "warm"];
const DENSITY_STORAGE_KEY = "niri-layout-demo/density";
const DENSITY_ORDER: readonly DensityMode[] = ["auto", "compact", "default", "touch"];
const DRAG_PREVIEW_STORAGE_KEY = "niri-layout-demo/dragPreview";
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

function themeLabel(theme: ThemeName, mode: ThemeMode): string {
  if (mode === "day") return "Day ink";
  if (mode === "night") return "Night OLED";
  if (mode === "warm") return "Warm";
  return theme === "night" ? "Auto · Night" : "Auto · Day";
}

function applyDocumentTheme(theme: ThemeName, mode: ThemeMode = themeMode): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = theme === "night" ? "dark" : "light";
  if (themeButton) {
    themeButton.textContent = `Theme: ${themeLabel(theme, mode)}`;
    themeButton.title =
      "Cycle theme: Auto (day/night by prefers-color-scheme) → Day ink → Night OLED → Warm eye-care";
  }
}

function densityLabel(density: DensityName, mode: DensityMode): string {
  if (mode === "compact") return "Compact";
  if (mode === "touch") return "Touch";
  if (mode === "default") return "Default";
  return density === "touch" ? "Auto · Touch" : "Auto · Default";
}

function applyDocumentDensity(density: DensityName, mode: DensityMode = densityMode): void {
  document.documentElement.dataset.density = density;
  document.documentElement.dataset.densityMode = mode;
  if (densityButton) {
    densityButton.textContent = `Density: ${densityLabel(density, mode)}`;
    densityButton.title =
      "Cycle density (typography + spacing + control size): Auto → Compact → Default → Touch";
  }
}

function dragPreviewLabel(mode: DragPreviewMode = dragPreviewMode): string {
  return mode === "element" ? "whole DOM" : "title";
}

function applyDragPreviewButton(): void {
  if (!dragPreviewButton) return;
  dragPreviewButton.textContent = `Drag: ${dragPreviewLabel()}`;
  dragPreviewButton.classList.toggle("is-on", dragPreviewMode === "element");
  dragPreviewButton.title = "Cycle drag preview: compact title chip ↔ whole pane/pipe DOM clone (G)";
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

const importEl = need("#import-sheet");
const importTextEl = need<HTMLTextAreaElement>("#import-text");
const importApplyEl = need<HTMLButtonElement>("#import-apply");
const importFillEl = need<HTMLButtonElement>("#import-fill");
const importCancelEl = need<HTMLButtonElement>("#import-cancel");
const importCloseEl = need<HTMLButtonElement>("#import-close");

const shortcutsEl = need("#shortcuts-sheet");
const shortcutsListEl = need("#shortcuts-list");
const shortcutsSearchEl = need<HTMLInputElement>("#shortcuts-search");
const shortcutsResetEl = need<HTMLButtonElement>("#shortcuts-reset");
const shortcutsCloseEl = need<HTMLButtonElement>("#shortcuts-close");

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
  if (!raw) return { doc: seedDoc(), errors: [], restored: false };
  const { doc, errors } = deserialize(raw);
  // A hopeless payload (unparseable JSON) falls back to the demo layout.
  if (errors.some((error) => error.startsWith("parse:"))) {
    return { doc: seedDoc(), errors, restored: false };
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
    ? `restore · reattached ${reattachedLayers} layer(s)`
    : "restore · localStorage"
  : "boot · seed workbench";

interface SurfaceRecord {
  kind: SurfaceKind;
  surface: Surface | null;
  detached: boolean;
  /** True once the surface actually detached its layer (distinguishes refusal). */
  opened: boolean;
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
  if (surfaces.size === 0) return "none";
  return [...surfaces.entries()].map(([layerId, record]) => `${layerId}:${record.kind}`).join(",");
}

// --- generated ids --------------------------------------------------------

let paneSeq = 0;

const ALL_PANE_KINDS: readonly PaneKind[] = [
  "graph",
  "code",
  "list",
  "diag",
  "log",
  "palette",
  "history",
  "shell",
  "blank",
];

/** Default pane creation is a JS shell so hosts can launch other pane kinds from it. */
function newPane(): Pane {
  paneSeq += 1;
  return makePane("shell", (id) => id in history.doc.nodes);
}

function newCyclePane(): Pane {
  paneSeq += 1;
  return nextPane(paneSeq, (id) => id in history.doc.nodes);
}

function newPaneOfKind(kind: PaneKind): Pane {
  paneSeq += 1;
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

function addPane(): void {
  addPaneWith(newPane());
}

function addPaneWith(pane: Pane, targetPipeId?: NodeId): string | null {
  const doc = history.doc;
  const root = rootPipeOf(doc);
  if (!root) return null;
  if (targetPipeId !== undefined) {
    const target = getPipe(doc, targetPipeId);
    if (!target) throw new Error(`unknown pipe "${targetPipeId}"`);
    const changed = commit(`insert-pane ${pane.id} → ${targetPipeId}`, [
      { type: "insert-pane", pane, parentId: targetPipeId, index: target.children.length },
      { type: "focus-pane", paneId: pane.id },
    ]);
    return changed ? pane.id : null;
  }
  const active = activePaneIdOf(doc);
  const owner = ownerPipeOfPane(doc, active);
  // Panes belong in a group pipe. When the active pane sits directly in the
  // horizontal root (e.g. right after Close all) or there is no pane yet, create a
  // fresh vertical pipe (default width = half the root viewport) around it.
  if (!owner || owner.id === root.id) {
    const position = active ? findNodePosition(doc, active) : null;
    const index =
      position && position.parentId === root.id ? position.index + 1 : root.children.length;
    const pipe = createPipe({
      id: uniqueNodeId("pipe"),
      flowAxis: "y",
      color: "#4aa8ff",
      children: [pane.id],
    });
    const changed = commit(`insert-pipe ${pipe.id} (pane ${pane.id})`, [
      { type: "insert-pipe", pipe, parentId: root.id, index, panes: [pane] },
      { type: "focus-pane", paneId: pane.id },
    ]);
    return changed ? pane.id : null;
  }
  const position = active ? findNodePosition(doc, active) : null;
  const index = position ? position.index + 1 : undefined;
  const changed = commit(`insert-pane ${pane.id}`, [
    {
      type: "insert-pane",
      pane,
      parentId: owner.id,
      ...(index !== undefined ? { index } : {}),
    },
    { type: "focus-pane", paneId: pane.id },
  ]);
  return changed ? pane.id : null;
}

/** Used by the renderer's group strip "+" button (and pop-out PiP mounts). */
/** Group strip name button: rename this pipe (pipeName is host-owned). */
function renamePipe(pipeId: NodeId): void {
  const pipe = getPipe(history.doc, pipeId);
  if (!pipe) return;
  const next = window.prompt("Pipe name", pipe.label ?? "");
  if (next === null) return;
  const label = next.trim();
  if (!label || label === pipe.label) return;
  commit(`set-pipe-meta ${pipeId} ${label}`, [{ type: "set-pipe-meta", pipeId, label }]);
}

function addPaneToPipe(pipeId: NodeId): void {
  addPaneWith(newPane(), pipeId);
}

function addPipeOfKind(kind: PaneKind = "shell", options: Omit<PaneLaunchOptions, "pipeId"> = {}): string | null {
  const doc = history.doc;
  const root = rootPipeOf(doc);
  if (!root) return null;
  const pane = launchedPane(kind, options);
  const pipe = createPipe({
    id: uniqueNodeId("pipe"),
    flowAxis: "y",
    label: "New group",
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
  addPipeOfKind("shell");
}

function addHistoryPane(): void {
  addPaneWith(newPaneOfKind("history"));
}

function addShellPane(): void {
  addPaneWith(newPaneOfKind("shell"));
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
    notify("The active pane sits directly in the layer root.", "warn");
    return;
  }
  commit(`remove-pipe ${pipe.id}`, [{ type: "remove-pipe", pipeId: pipe.id }]);
}

function togglePipeFlow(): void {
  const doc = history.doc;
  const pipe = activePipeOf(doc);
  if (!pipe) {
    notify("Select a pane inside a pipe first.", "warn");
    return;
  }
  const flow = resolvePipeTraits(doc, pipe.id).flow === "tabs" ? "scroll" : "tabs";
  commit(`set-pipe-flow ${pipe.id} ${flow}`, [{ type: "set-pipe-flow", pipeId: pipe.id, flow }]);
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
    notify("Select a pane inside a pipe first.", "warn");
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

function setNodeSize(value: string): void {
  const doc = history.doc;
  const target = sizeTargetOf(doc);
  if (!target) {
    notify("Select a pane first.", "warn");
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
  history.reset(seedDoc());
  handle.update(history.doc);
  lastCommand = "reset · seed workbench";
  renderStatus();
  renderLayers();
  scheduleSave();
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.scrollToPane(paneId, "center");
  focusActivePane();
  notify("Workbench restored.", "info");
}

/** Close all children of the active layer's root (root manager Close all / JS shell close_all). */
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

function addManyPanes(count = 100): void {
  const doc = history.doc;
  const pipe = ownerPipeOfPane(doc, activePaneIdOf(doc)) ?? rootPipeOf(doc);
  if (!pipe) return;
  const start = pipe.children.length;
  const commands: LayoutCommand[] = [];
  let last: Pane | null = null;
  for (let index = 0; index < count; index += 1) {
    const pane = newCyclePane();
    last = pane;
    commands.push({ type: "insert-pane", pane, parentId: pipe.id, index: start + index });
  }
  if (last) commands.push({ type: "focus-pane", paneId: last.id });
  commit(`insert-pane ×${count}`, commands);
}

async function copyJson(): Promise<void> {
  const json = serialize(history.doc);
  lastCommand = "copy-json";
  renderStatus();
  try {
    await navigator.clipboard.writeText(json);
    notify("Layout JSON copied to the clipboard.", "info");
  } catch {
    importTextEl.value = json;
    openSheet(importEl);
    notify("Clipboard blocked — JSON placed in the import box.", "warn");
  }
}

function applyImport(): void {
  const raw = importTextEl.value.trim();
  if (raw.length === 0) {
    notify("Nothing to import.", "warn");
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
  closeSheet(importEl);
  focusActivePane();
  if (errors.length > 0) {
    notify(`Imported with ${errors.length} repaired issue(s): ${errors[0] ?? ""}`, "warn");
  } else {
    notify("Layout imported.", "info");
  }
}

// --- overlay layer --------------------------------------------------------

function toggleOverlay(): void {
  const doc = history.doc;
  if (!overlayExists(doc)) {
    notify("This document has no overlay layer.", "warn");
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
    notify(`Layer ${layerId} is detached in the ${kind} surface.`, "warn");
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

/** Restore the overlay layer to its hidden style and re-enable it in-doc. */
function restoreHiddenLayer(layerId: LayerId): boolean {
  const changedDetached = history.apply({
    type: "set-layer-detached",
    layerId,
    detached: false,
  });
  const changedStyle = history.apply({
    type: "set-layer-style",
    layerId,
    style: { ...OVERLAY_HIDDEN },
  });
  let changedFocus = false;
  if (history.doc.activeLayerId === layerId) {
    changedFocus = history.apply({ type: "focus-layer", layerId: LAYER_WORKBENCH });
  }
  if (changedDetached || changedStyle || changedFocus) {
    afterChange("pop-out · restore");
    return true;
  }
  return false;
}

function handleSurfaceClosed(layerId: LayerId): void {
  const record = surfaces.get(layerId);
  surfaces.delete(layerId);
  if (record && record.kind !== "layer" && !record.opened) {
    notify(`Pop-out ${record.kind} did not open (blocked or unavailable).`, "warn");
  }
  const changed = restoreHiddenLayer(layerId);
  if (!changed) refreshChrome();
  else {
    lastCommand = "pop-out · closed";
    refreshChrome();
  }
}

function closeSurface(layerId: LayerId): void {
  const record = surfaces.get(layerId);
  if (!record) return;
  surfaces.delete(layerId);
  if (record.surface && !record.surface.closed) {
    record.surface.close();
  } else if (record.kind !== "layer") {
    const changed = restoreHiddenLayer(layerId);
    if (!changed) refreshChrome();
  } else {
    refreshChrome();
  }
}

function closeAllSurfaces(): void {
  for (const layerId of [...surfaces.keys()]) closeSurface(layerId);
}

function prepareOverlayInSurface(label: string, focusLayerId: LayerId): void {
  const styleChanged = history.apply({
    type: "set-layer-style",
    layerId: LAYER_OVERLAY,
    style: { ...OVERLAY_SHOWN },
  });
  const focusChanged = history.apply({ type: "focus-layer", layerId: focusLayerId });
  if (styleChanged || focusChanged) afterChange(label);
  else refreshChrome();
}

function openPopout(kind: SurfaceKind): void {
  if (!overlayExists(history.doc)) {
    notify("This document has no overlay layer.", "warn");
    return;
  }
  closeSurface(LAYER_OVERLAY);

  if (kind === "layer") {
    surfaces.set(LAYER_OVERLAY, { kind, surface: null, detached: false, opened: false });
    prepareOverlayInSurface("pop-out · layer", LAYER_OVERLAY);
    const pane = getLayer(history.doc, LAYER_OVERLAY)?.activePaneId;
    if (pane) handle.focusPane(pane);
    refreshChrome();
    return;
  }

  // Make the layer visible for the pop-out and keep the main window on another
  // layer; openSurface then marks it detached so the main renderer hides it.
  prepareOverlayInSurface(`pop-out · prepare ${kind}`, LAYER_WORKBENCH);

  try {
    const surface = openSurface(handle, {
      layerId: LAYER_OVERLAY,
      kind,
      dispatch: surfaceDispatch,
      ...(kind === "window" || kind === "tab"
        ? { url: new URL("popout.html", window.location.href).href }
        : {}),
      ...(kind === "window" ? { windowFeatures: "popup=yes,width=1040,height=720" } : {}),
      mount: {
        renderPane: renderPaneContent,
        paneClass: paneClassOf,
        bounds: DEMO_BOUNDS,
        interactive: INTERACTION,
        onAddPane: ({ pipeId }) => addPaneToPipe(pipeId),
      onPipeRenameRequest: (pipeId) => renamePipe(pipeId),
      },
      onClose: () => handleSurfaceClosed(LAYER_OVERLAY),
    });
    const layer = getLayer(history.doc, LAYER_OVERLAY);
    const detached = Boolean(layer?.detached);
    surfaces.set(LAYER_OVERLAY, { kind, surface, detached, opened: detached });
    // PiP shares the realm but not the host document's stylesheets; copy them
    // once the PiP window exists (window/tab load popout.html + style.css).
    if (kind === "pip") copyHostStylesToPip(surface);
    lastCommand = `open-surface ${kind}`;
    refreshChrome();
  } catch (error) {
    restoreHiddenLayer(LAYER_OVERLAY);
    lastCommand = `open-surface ${kind} failed`;
    refreshChrome();
    notify(
      `Pop-out ${kind} failed: ${error instanceof Error ? error.message : String(error)}`,
      "warn",
    );
  }
}

/**
 * Document Picture-in-Picture gets `ensureStyles()` (the adapter base sheet)
 * plus copied theme vars/body theme from `openSurface`, but not the host's own
 * stylesheets. Copy the main document's `<link rel=stylesheet>` / `<style>`
 * nodes into the PiP document so the shared pane renderer looks identical.
 */
function copyHostStylesToPip(surface: Surface): void {
  let timer: number | null = null;
  let attempts = 0;
  const stop = (): void => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
  const tick = (): void => {
    attempts += 1;
    if (surface.closed || attempts > 100) {
      stop();
      return;
    }
    const pipWindow = surface.window;
    const pipDoc = pipWindow?.document;
    if (!pipDoc?.head) return;
    if (pipDoc.getElementById("niri-demo-pip-host-styles")) {
      stop();
      return;
    }
    for (const node of Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))) {
      if (node.id === "niri-layout-base-styles") continue;
      const clone = node.cloneNode(true) as HTMLElement;
      if (clone.tagName === "LINK") {
        const href = (node as HTMLLinkElement).href;
        if (href) clone.setAttribute("href", href);
      }
      clone.setAttribute("data-demo-pip-copy", "true");
      pipDoc.head.appendChild(pipDoc.adoptNode(clone) ?? clone);
    }
    const marker = pipDoc.createElement("meta");
    marker.id = "niri-demo-pip-host-styles";
    pipDoc.head.appendChild(marker);
    stop();
  };
  timer = window.setInterval(tick, 30);
  tick();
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

const ACTIONS: readonly ToolbarAction[] = [
  {
    id: "add-pane",
    label: "Pane +",
    hint: "Insert a pane next to the active one",
    category: "Layout",
    defaultKeys: ["N"],
    run: addPane,
  },
  {
    id: "add-pipe",
    label: "Pipe +",
    hint: "Insert a new scrolling pipe with a pane",
    category: "Layout",
    defaultKeys: ["Shift+N"],
    run: addPipe,
  },
  {
    id: "close-pane",
    label: "Pane −",
    hint: "Remove the active pane",
    category: "Layout",
    defaultKeys: ["X"],
    run: closePane,
    enabled: () => activePaneIdOf(history.doc) !== null,
  },
  {
    id: "close-pipe",
    label: "Pipe −",
    hint: "Remove the pipe holding the active pane",
    category: "Layout",
    defaultKeys: ["Shift+X"],
    run: closePipe,
    enabled: () => removablePipeOf(history.doc) !== null,
  },
  {
    id: "undo",
    label: "↶",
    hint: "Undo the last structural edit (Ctrl/Cmd+Z)",
    category: "History",
    defaultKeys: ["Mod+Z"],
    run: undo,
    enabled: () => history.canUndo,
  },
  {
    id: "redo",
    label: "↷",
    hint: "Redo (Ctrl/Cmd+Shift+Z)",
    category: "History",
    defaultKeys: ["Mod+Shift+Z"],
    run: redo,
    enabled: () => history.canRedo,
  },
  {
    id: "history-pane",
    label: "History pane",
    hint: "Insert a live operation-history pane",
    category: "Panes",
    defaultKeys: ["Alt+E"],
    run: addHistoryPane,
  },
  {
    id: "shell-pane",
    label: "JS shell pane",
    hint: "Insert a JS eval shell pane",
    category: "Panes",
    defaultKeys: ["Alt+J"],
    run: addShellPane,
  },
  { id: "reset", label: "Reset", hint: "Reset to the seed workbench", category: "Layout", defaultKeys: [], run: resetDemo },
  {
    id: "pipe-flow",
    label: "Flow: scroll",
    hint: "Toggle the active pipe between scroll and tabs (set-pipe-flow)",
    category: "Layout",
    defaultKeys: ["F"],
    run: togglePipeFlow,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "group-meta",
    label: "Group: —",
    hint: "Cycle the active pipe's label + colour (set-pipe-meta)",
    category: "Layout",
    defaultKeys: ["R"],
    run: cycleGroupMeta,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "stress",
    label: "+100 panes",
    hint: "Insert 100 panes as one undo step",
    category: "Layout",
    defaultKeys: [],
    run: () => addManyPanes(100),
  },
  {
    id: "copy",
    label: "Copy JSON",
    hint: "Copy serialize(doc) to the clipboard",
    category: "Layout",
    defaultKeys: [],
    run: () => void copyJson(),
  },
  {
    id: "import",
    label: "Import",
    hint: "Paste a layout doc and load it",
    category: "Layout",
    defaultKeys: [],
    run: () => openSheet(importEl),
  },
  {
    id: "overlay",
    label: "Overlay",
    hint: "Show/hide the overlay layer",
    category: "View",
    defaultKeys: ["O"],
    run: toggleOverlay,
  },
  {
    id: "layers",
    label: "Layers",
    hint: "Show the layer z stack (S)",
    category: "View",
    defaultKeys: ["S"],
    run: toggleLayersPanel,
  },
  {
    id: "popout-layer",
    label: "Layer",
    hint: "Pop out: focus the overlay layer in this document",
    category: "Pop out",
    defaultKeys: [],
    run: () => openPopout("layer"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "popout-pip",
    label: "PiP",
    hint: "Pop out: overlay layer in a Document Picture-in-Picture window",
    category: "Pop out",
    defaultKeys: [],
    run: () => openPopout("pip"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "popout-window",
    label: "Window",
    hint: "Pop out: overlay layer in a separate window (BroadcastChannel bridge)",
    category: "Pop out",
    defaultKeys: [],
    run: () => openPopout("window"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "popout-tab",
    label: "Tab",
    hint: "Pop out: overlay layer in a browser tab (BroadcastChannel bridge)",
    category: "Pop out",
    defaultKeys: [],
    run: () => openPopout("tab"),
    enabled: () => overlayExists(history.doc),
  },
  {
    id: "theme",
    label: "Theme: Auto",
    hint: "Cycle theme: Auto (day/night by prefers-color-scheme) → Day ink → Night OLED → Warm eye-care",
    category: "View",
    defaultKeys: ["T"],
    run: cycleTheme,
  },
  {
    id: "density",
    label: "Density: Auto",
    hint: "Cycle density (typography + spacing + controls): Auto → Compact → Default → Touch",
    category: "View",
    defaultKeys: ["D"],
    run: cycleDensity,
  },
  {
    id: "drag-preview",
    label: "Drag: title",
    hint: "Cycle drag preview: compact title chip ↔ whole pane/pipe DOM clone (G)",
    category: "View",
    defaultKeys: ["G"],
    run: cycleDragPreview,
  },
  {
    id: "shortcuts",
    label: "Keys",
    hint: "Open the keyboard shortcut settings (Mod+/)",
    category: "Help",
    defaultKeys: ["Mod+/"],
    run: toggleShortcuts,
  },
  {
    id: "help",
    label: "Help",
    hint: "Show keyboard, pointer and model help (?)",
    category: "Help",
    defaultKeys: ["?"],
    run: toggleHelp,
  },
];

const shortcutDefinitions: ShortcutDefinition[] = ACTIONS.map((action) => ({
  id: action.id,
  title: action.label === "↶" ? "Undo" : action.label === "↷" ? "Redo" : action.label,
  category: action.category,
  defaultKeys: action.defaultKeys,
  hint: action.hint,
}));

const shortcuts = createShortcutManager(shortcutDefinitions);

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
  button.title = action.hint;
  button.textContent = action.label;
  button.addEventListener("click", () => action.run());
  actionsEl.append(button);
  actionButtons.set(action.id, button);
  return button;
}

function buildToolbar(): void {
  addButton("undo");
  addButton("redo");
  addButton("reset");
  addButton("pipe-flow");

  const field = document.createElement("label");
  field.className = "size-field";
  field.title = "set-node-size for the active pane";
  const caption = document.createElement("span");
  caption.textContent = "size";
  const select = document.createElement("select");
  select.id = "size-select";
  select.setAttribute("aria-label", "Active pane size");
  for (const value of ["fit", "fill", "420", "240"]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
  const custom = document.createElement("option");
  custom.value = "";
  custom.textContent = "auto";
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
  addDivider();
  addButton("stress");
  addDivider();
  addButton("copy");
  addDivider();
  themeButton = addButton("theme");
  densityButton = addButton("density");
  addDivider();
  addToolLabel("pop out");
  addButton("popout-layer");
  addButton("popout-pip");
  addButton("popout-window");
  addButton("popout-tab");

  flowButton = actionButtons.get("pipe-flow") ?? null;
  dragPreviewButton = actionButtons.get("drag-preview") ?? null;
  applyDragPreviewButton();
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
      ? `out · ${surfaces.get(layer.id)?.kind ?? "pop-out"}`
      : active
        ? "active"
        : hiddenByStyle
          ? "hidden"
          : "inert";

    row.append(z, name, state);
    row.addEventListener("click", () => focusLayer(layer.id));
    layerListEl.append(row);
  });

  const open = isOverlayOpen(doc);
  overlayToggleEl.textContent = open ? "Hide overlay" : "Show overlay";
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
  return widths.length > 0 ? widths.join("·") : "empty";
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
    ? `${layer.id} · ${pane ? (pane.title ?? pane.id) : "no pane"}`
    : "no layer";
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
    flowButton.textContent = `Flow: ${flow}`;
    flowButton.classList.toggle("is-on", flow === "tabs");
    flowButton.disabled = activePipe === null;
  }

  applyDragPreviewButton();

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
  statusGeometryEl.textContent = `${viewport} · pipes ${pipeExtentSummary(doc)} · scroll ${scroll}/${maxScroll} · surface ${surfaceKindSummary()}`;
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
  statusFpsEl.textContent = `${Math.min(999, fps)} fps · p50 ${p50.toFixed(1)}ms · p95 ${p95.toFixed(1)}ms`;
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
    window.localStorage.setItem(STORAGE_KEY, serialize(history.doc));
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
  if (element === importEl) {
    importTextEl.focus();
    importTextEl.select();
  } else if (element === shortcutsEl) {
    renderShortcuts();
    shortcutsSearchEl.focus();
    shortcutsSearchEl.select();
  } else {
    helpCloseEl.focus();
  }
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

// --- JS shell state + optional lazy CodeMirror 6 editor -------------------

const shellStateStore = createMemoryShellStateStore();
const loadCodeMirrorEditor: ShellEditorLoader = async (options) => {
  const { createCodeMirrorEditor } = await import("@niri-layout/shell-codemirror");
  return createCodeMirrorEditor(options);
};

// --- pane rendering -------------------------------------------------------

function renderDemoPane(pane: Pane, slot: HTMLElement): void | (() => void) {
  const kind = paneKindOf(pane);
  if (kind === "history") {
    return renderHistoryPane(pane, slot, {
      history,
      describe,
      undo,
      redo,
      undoTo: jumpHistoryTo,
    });
  }
  if (kind === "shell") {
    return mountShellPane(slot, {
      pane,
      host: {
        kinds: ALL_PANE_KINDS,
        actions: ACTIONS.map((action) => action.id),
        addPane: (targetKind, options) =>
          addPaneWith(
            launchedPane(targetKind ?? "list", options ?? {}),
            options?.pipeId,
          ),
        addPipe: (targetKind, options) =>
          addPipeOfKind((targetKind ?? "list") as PaneKind, options ?? {}),
        runAction: (actionId) => {
          const action = actionById.get(actionId);
          if (!action) throw new Error(`unknown action "${actionId}"`);
          if (action.enabled && !action.enabled()) return false;
          action.run();
          return true;
        },
        closeAll: closeAllRoot,
      },
      store: shellStateStore,
      loadEditor: loadCodeMirrorEditor,
    });
  }
  return renderPaneContent(pane, slot);
}

// --- mount ----------------------------------------------------------------

buildToolbar();
layersEl.hidden = true;

handle = mountLayout(layoutEl, {
  doc: history.doc,
  bounds: DEMO_BOUNDS,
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
  renderPipeManagerActions(pipe, slot, context) {
    if (!context.root) return;
    const addHostButton = (
      action: string,
      label: string,
      title: string,
      onClick: () => void,
    ): HTMLButtonElement => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nl-pipe-manager-btn nl-pipe-manager-host-btn";
      button.dataset.hostManagerAction = action;
      button.textContent = label;
      button.title = title;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        onClick();
      });
      slot.appendChild(button);
      return button;
    };
    addHostButton("keys", "Keys", "Open keyboard shortcut settings (Mod+/)", toggleShortcuts);
    addHostButton("import", "Import JSON", "Import a layout JSON document", () => openSheet(importEl));
    const layersBtn = addHostButton(
      "layers",
      "Layers",
      "Show/hide the layer z stack (S)",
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
  renderPane: renderDemoPane,
  renderPaneActions(pane, slot) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "pane-close-btn";
    close.textContent = "×";
    close.title = `Close ${pane.title ?? pane.id}`;
    close.setAttribute("aria-label", `Close ${pane.title ?? pane.id}`);
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      commit(`remove-pane ${pane.id}`, [{ type: "remove-pane", paneId: pane.id }]);
    });
    slot.appendChild(close);
  },
  paneClass: paneClassOf,
});

handle.onUpdate(() => emitHistoryEvent());
applyDragPreviewButton();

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
      "#layers, .nl-pipe-manager, [data-manager-tab], [data-manager-action], .nl-pipe-strip-add, .nl-pipe-strip-tab, button, a, input, select, textarea, [contenteditable], [data-no-drag]",
    )
  ) {
    return;
  }
  event.preventDefault();
  handle.openPipeManager(null);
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
importCloseEl.addEventListener("click", () => closeSheet(importEl));
importCancelEl.addEventListener("click", () => closeSheet(importEl));
importApplyEl.addEventListener("click", applyImport);
importFillEl.addEventListener("click", () => {
  importTextEl.value = serialize(history.doc);
});
shortcutsCloseEl.addEventListener("click", () => closeSheet(shortcutsEl));
shortcutsResetEl.addEventListener("click", () => {
  shortcuts.reset();
  renderShortcuts();
});
shortcutsSearchEl.addEventListener("input", () => renderShortcuts());

for (const overlay of [helpEl, importEl, shortcutsEl]) {
  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) closeSheet(overlay);
  });
}

// --- shortcuts sheet ------------------------------------------------------

let recordingShortcut: string | null = null;

function toggleShortcuts(): void {
  if (!shortcutsEl.hidden) {
    closeSheet(shortcutsEl);
    focusActivePane();
    return;
  }
  openSheet(shortcutsEl);
}

function renderShortcuts(): void {
  const query = shortcutsSearchEl.value.trim().toLowerCase();
  const conflictMap = new Map<string, string[]>();
  for (const conflict of shortcuts.conflicts()) conflictMap.set(conflict.combo, conflict.actionIds);
  const records = shortcuts.all().filter((record) => {
    if (recordingShortcut && record.id === recordingShortcut) return true;
    if (!query) return true;
    return `${record.category} ${record.title} ${record.hint ?? ""} ${record.keys.join(" ")}`
      .toLowerCase()
      .includes(query);
  });
  shortcutsListEl.replaceChildren();
  if (records.length === 0) {
    shortcutsListEl.appendChild(div("shortcut-empty", "No shortcuts match this filter."));
    return;
  }
  for (const record of records) {
    const row = document.createElement("div");
    row.className = "shortcut-row";
    row.dataset.shortcutId = record.id;
    const command = document.createElement("div");
    command.className = "shortcut-command";
    const category = document.createElement("span");
    category.className = "shortcut-category";
    category.textContent = record.category;
    const title = document.createElement("span");
    title.className = "shortcut-title";
    title.textContent = record.title;
    const hint = document.createElement("span");
    hint.className = "shortcut-hint";
    hint.textContent = record.hint ?? "";
    command.append(category, title, hint);

    const keysWrap = document.createElement("div");
    keysWrap.className = "shortcut-keys";
    const keyButton = document.createElement("button");
    keyButton.type = "button";
    keyButton.className = "shortcut-key-btn" + (recordingShortcut === record.id ? " is-recording" : "");
    keyButton.title = "Click, then press a key combination (Esc cancels)";
    keyButton.dataset.shortcutRecord = record.id;
    if (recordingShortcut === record.id) {
      keyButton.textContent = "Press keys… (Esc cancels)";
    } else if (record.keys.length === 0) {
      keyButton.textContent = "Unassigned";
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
      badge.textContent = `conflict: ${conflict.join(", ")}`;
      keysWrap.appendChild(badge);
    }
    if (record.keys.length > 0) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "shortcut-clear";
      clear.textContent = "×";
      clear.title = "Clear this binding";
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
    }
    return;
  }
  if (typing) return;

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
    };
  }
}

window.__niriDemo = {
  handle,
  history,
  doc: () => history.doc,
  serialize: () => serialize(history.doc),
  surface: () => surfaceKindSummary(),
};

// --- first paint ----------------------------------------------------------

renderStatus();
renderLayers();
if (bootState.errors.length > 0) {
  notify(`Restored with ${bootState.errors.length} repaired issue(s): ${bootState.errors[0] ?? ""}`, "warn");
}
const bootPane = activePaneIdOf(history.doc);
if (bootState.restored && bootPane) {
  handle.scrollToPane(bootPane, "nearest");
}
window.requestAnimationFrame(frameLoop);
scheduleSave();
