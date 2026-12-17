/**
 * Pop-out entry page: mounts one layer (a detached active pane/pipe carrier or
 * the overlay layer) in its own document.
 *
 * `mountPopoutPage` requests the layer's slice of the doc from the main window
 * over a BroadcastChannel, forwards renderer commands back, and tells the main
 * window `bye` on unload. Pane hooks (title bar address shell controls, close
 * buttons, live shell) are shared with the main window via `createDemoPaneHooks`.
 */
import {
  activeLayer,
  activeRootPipe,
  closePipeChildrenCommands,
  createPipe,
  planPaneInsertion,
  rootBranchInsertIndex,
  type LayoutCommand,
  type NodeId,
  type Pane,
} from "@niri-layout/core";
import {
  mountPopoutPage,
  type DensityMode,
  type DensityName,
  type LayoutHandle,
  type ThemeMode,
  type ThemeName,
} from "@niri-layout/dom";
import {
  createMemoryShellStateStore,
  type ShellEditorLoader,
  type ShellHost,
} from "@niri-layout/shell-web";
import {
  ALL_PANE_KINDS,
  DEMO_BOUNDS,
  isExclusivePane,
  loadShellEditorMode,
  makePane,
  paneTypeChoices as makePaneTypeChoices,
  resolveNewPaneKind,
  type PaneKind,
} from "./layoutDoc.ts";
import { createDemoPaneHooks } from "./demoHooks.ts";
import { createAppI18n, loadLocale, syncDocumentLocale } from "./i18n.ts";

const root = document.getElementById("root");
if (!(root instanceof HTMLElement)) throw new Error("popout: missing #root");
const i18n = createAppI18n(loadLocale());
syncDocumentLocale(i18n);
function paneTypeChoices(): Array<{ id: string; label: string }> {
  return makePaneTypeChoices((key, fallback) => (i18n.has(key) ? i18n.t(key) : fallback));
}
document.title = i18n.t("demo.app.popoutTitle");
root.setAttribute("aria-label", i18n.t("demo.app.popoutRootAria"));

const THEME_STORAGE_KEY = "niri-layout-demo/theme";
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
const themeMode = loadThemeMode();
const DENSITY_STORAGE_KEY = "niri-layout-demo/density";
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
const densityMode = loadDensityMode();
function applyDocumentDensity(density: DensityName): void {
  document.documentElement.dataset.density = density;
  document.documentElement.dataset.densityMode = densityMode;
}
applyDocumentDensity(resolveDocumentDensity(densityMode));
function applyDocumentTheme(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = themeMode;
  document.documentElement.style.colorScheme = theme === "night" ? "dark" : "light";
}
applyDocumentTheme(resolveDocumentTheme(themeMode));

const params = new URLSearchParams(window.location.search);
const channel = params.get("channel") ?? "";
let handle: LayoutHandle | null = null;
let bridge: BroadcastChannel | null = null;
let paneSeq = 0;

function postCommands(commands: readonly LayoutCommand[]): void {
  if (!channel || commands.length === 0) return;
  bridge ??= new BroadcastChannel(`niri-layout:${channel}`);
  bridge.postMessage({ t: "commands", cmds: [...commands] });
}

function postCommand(command: LayoutCommand): void {
  postCommands([command]);
}

function nextPane(kind: PaneKind, options?: { id?: string; title?: string; size?: Pane["size"] }): Pane | null {
  if (!ALL_PANE_KINDS.includes(kind)) {
    throw new Error(`unknown pane kind "${kind}"; expected ${ALL_PANE_KINDS.join(" | ")}`);
  }
  if (!handle) return null;
  const doc = handle.doc;
  if (options?.id !== undefined && (!options.id || doc.nodes[options.id])) {
    throw new Error(`invalid or duplicate pane id "${options.id}"`);
  }
  // Never pass a `taken` predicate that always rejects: makePane would loop
  // forever. Generate a free `pop-*` id in the caller instead.
  const base = makePane(kind);
  let id = options?.id;
  while (!id || doc.nodes[id]) {
    paneSeq += 1;
    id = `pop-${paneSeq}-${base.id}`;
  }
  return {
    ...base,
    id,
    ...(options?.title !== undefined ? { title: options.title } : {}),
    ...(options?.size !== undefined ? { size: options.size } : {}),
  };
}

function uniquePopPipeId(doc: LayoutHandle["doc"]): string {
  for (;;) {
    paneSeq += 1;
    const id = `pop-pipe-${paneSeq}`;
    if (!doc.nodes[id]) return id;
  }
}

function activeLayerRoot(doc: LayoutHandle["doc"]) {
  const layer = activeLayer(doc);
  const root = activeRootPipe(doc);
  return layer && root ? { layer, root } : null;
}

function addPaneFromShell(kind: string | undefined, options?: { id?: string; title?: string; size?: Pane["size"]; pipeId?: string }): string | null {
  if (!handle) return null;
  const doc = handle.doc;
  const plan = planPaneInsertion(
    doc,
    options?.pipeId !== undefined ? { targetPipeId: options.pipeId } : {},
  );
  if (!plan) {
    if (options?.pipeId !== undefined) throw new Error(`unknown pipe "${options.pipeId}"`);
    return null;
  }
  // Explicit kind wins; omitted resolves the target pipe's inherited trait.
  const resolvedKind = kind ?? resolveNewPaneKind(doc, plan.traitPipeId);
  const pane = nextPane(resolvedKind as PaneKind, options);
  if (!pane) return null;
  if (plan.wrapNewPipe) {
    const pipe = createPipe({
      id: uniquePopPipeId(doc),
      flowAxis: "y",
      color: "#4aa8ff",
      children: [pane.id],
    });
    postCommands([
      { type: "insert-pipe", pipe, parentId: plan.parentId, index: plan.index, panes: [pane] },
      { type: "focus-pane", paneId: pane.id },
    ]);
  } else {
    postCommands([
      { type: "insert-pane", pane, parentId: plan.parentId, index: plan.index },
      { type: "focus-pane", paneId: pane.id },
    ]);
  }
  return pane.id;
}

function addPipeFromShell(kind: string | undefined, options?: { title?: string; size?: Pane["size"] }): string | null {
  if (!handle) return null;
  const doc = handle.doc;
  const info = activeLayerRoot(doc);
  if (!info) return null;
  const resolvedKind = kind ?? resolveNewPaneKind(doc, info.root.id);
  const pane = nextPane(resolvedKind as PaneKind, options);
  if (!pane) return null;
  const pipe = createPipe({
    id: uniquePopPipeId(doc),
    flowAxis: "y",
    label: i18n.t("demo.groups.newGroup"),
    color: "#c39dff",
    children: [pane.id],
  });
  const index = rootBranchInsertIndex(doc, info.root.id, info.layer.activePaneId);
  postCommands([
    { type: "insert-pipe", pipe, parentId: info.root.id, index, panes: [pane] },
    { type: "focus-pane", paneId: pane.id },
  ]);
  return pipe.id;
}

const shellHost: ShellHost = {
  kinds: ALL_PANE_KINDS,
  actions: ["add-pane", "add-pipe", "close-pane"],
  addPane: (kind, options) => addPaneFromShell(kind, options),
  addPipe: (kind, options) => addPipeFromShell(kind, options),
  runAction: (actionId) => {
    if (!handle) return false;
    if (actionId === "add-pane") return addPaneFromShell(undefined) !== null;
    if (actionId === "add-pipe") return addPipeFromShell(undefined) !== null;
    if (actionId === "close-pane") {
      const active = activeLayerRoot(handle.doc)?.layer.activePaneId;
      if (!active) return false;
      postCommand({ type: "remove-pane", paneId: active });
      return true;
    }
    return false;
  },
  closeAll: () => {
    if (!handle) return;
    const info = activeLayerRoot(handle.doc);
    if (!info) return;
    postCommands(closePipeChildrenCommands(handle.doc, info.root.id));
  },
};

const loadEditor: ShellEditorLoader = async (options) => {
  const { createCodeMirrorEditor } = await import("@niri-layout/shell-codemirror");
  return createCodeMirrorEditor(options);
};

const hooks = createDemoPaneHooks({
  i18n,
  shellStore: createMemoryShellStateStore(),
  shellHost,
  loadEditor,
  shouldLoadEditor: () => loadShellEditorMode() === "auto",
  closePane: (paneId) => postCommand({ type: "remove-pane", paneId }),
});

function addPaneToPipe(pipeId: NodeId): void {
  if (!handle) return;
  const doc = handle.doc;
  const plan = planPaneInsertion(doc, { targetPipeId: pipeId });
  if (!plan) return;
  const pane = nextPane(resolveNewPaneKind(doc, pipeId));
  if (!pane) return;
  postCommands([
    { type: "insert-pane", pane, parentId: plan.parentId, index: plan.index },
    { type: "focus-pane", paneId: pane.id },
  ]);
}

function renamePipe(pipeId: NodeId): void {
  const pipe = handle?.doc.nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return;
  const next = window.prompt(i18n.t("demo.dialogs.pipeName"), pipe.label ?? "");
  if (next === null) return;
  const label = next.trim();
  if (!label || label === pipe.label) return;
  postCommand({ type: "set-pipe-meta", pipeId, label });
}

mountPopoutPage(root, {
  ...hooks,
  paneExclusive: isExclusivePane,
  paneTypes: paneTypeChoices,
  bounds: DEMO_BOUNDS,
  interactive: { dragThreshold: 4, dragSource: "header", resizeStep: 40 },
  theme: themeMode,
  onThemeChange(theme) {
    applyDocumentTheme(theme);
  },
  density: densityMode,
  onDensityChange(density) {
    applyDocumentDensity(density);
  },
  onAddPane: ({ pipeId }) => addPaneToPipe(pipeId),
  onPipeRenameRequest: (pipeId) => renamePipe(pipeId),
  i18n,
  onHandle(next) {
    handle = next;
  },
});

window.addEventListener("pagehide", () => {
  bridge?.close();
  bridge = null;
});
