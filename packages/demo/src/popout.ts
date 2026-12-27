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
  PIPE_HUE_COLOR_KEYS,
  activeLayer,
  activeRootPipe,
  autoPipeIdentity,
  closePipeChildrenCommands,
  createPipe,
  insertionCommands,
  planPaneInsertion,
  resolveUiPreferences,
  rootBranchInsertIndex,
  siblingPipeLabels,
  type LayoutCommand,
  type NodeId,
  type Pane,
} from "@niri-layout/core";
import {
  mountPopoutPage,
  resolveDensity,
  resolveTheme,
  type DensityMode,
  type DensityName,
  type LayoutHandle,
  type ThemeMode,
  type ThemeName,
} from "@niri-layout/dom";
import { createMemoryShellStateStore, type ShellHost } from "@niri-layout/shell";
import type { ShellEditorLoader } from "@niri-layout/dom/shell";
import {
  ALL_PANE_KINDS,
  DEMO_BOUNDS,
  makePane,
  resolveNewPaneKind,
  type PaneKind,
} from "./layoutDoc.ts";
import { createDemoPaneHooks } from "./demoHooks.ts";
import { createAppI18n, loadLocale, syncDocumentLocale } from "./i18n.ts";
import { MODIFIER_STORAGE_KEY, loadModifierPreference } from "./modifier.ts";

const root = document.getElementById("root");
if (!(root instanceof HTMLElement)) throw new Error("popout: missing #root");
const i18n = createAppI18n(loadLocale());
syncDocumentLocale(i18n);
document.title = i18n.t("demo.app.popoutTitle");
root.setAttribute("aria-label", i18n.t("demo.app.popoutRootAria"));

function applyDocumentTheme(theme: ThemeName, mode: ThemeMode): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = theme === "night" ? "dark" : "light";
}
function applyDocumentDensity(density: DensityName, mode: DensityMode): void {
  document.documentElement.dataset.density = density;
  document.documentElement.dataset.densityMode = mode;
}
// Initial defaults until the main window sends the layout slice with doc.ui.
applyDocumentTheme(resolveTheme("auto"), "auto");
applyDocumentDensity(resolveDensity("auto"), "auto");
let shellEditorMode = "auto";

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
  const doc = handle.layout.doc;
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

function uniquePopPipeId(doc: LayoutHandle["layout"]["doc"]): string {
  for (;;) {
    paneSeq += 1;
    const id = `pop-pipe-${paneSeq}`;
    if (!doc.nodes[id]) return id;
  }
}

function activeLayerRoot(doc: LayoutHandle["layout"]["doc"]) {
  const layer = activeLayer(doc);
  const root = activeRootPipe(doc);
  return layer && root ? { layer, root } : null;
}

function addPaneFromShell(kind: string | undefined, options?: { id?: string; title?: string; size?: Pane["size"]; pipeId?: string }): string | null {
  if (!handle) return null;
  const doc = handle.layout.doc;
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
  postCommands(insertionCommands(plan, pane));
  return pane.id;
}

function addPipeFromShell(kind: string | undefined, options?: { title?: string; size?: Pane["size"] }): string | null {
  if (!handle) return null;
  const doc = handle.layout.doc;
  const info = activeLayerRoot(doc);
  if (!info) return null;
  const resolvedKind = kind ?? resolveNewPaneKind(doc, info.root.id);
  const pane = nextPane(resolvedKind as PaneKind, options);
  if (!pane) return null;
  const pipeId = uniquePopPipeId(doc);
  const identity = autoPipeIdentity({
    id: pipeId,
    takenLabels: siblingPipeLabels(doc, info.root.id),
    colorNames: PIPE_HUE_COLOR_KEYS.map((key) => i18n.t(`dom.pipeHueColors.${key}`)),
  });
  const pipe = createPipe({
    id: pipeId,
    flowAxis: "y",
    label: identity.label,
    color: identity.color,
    children: [pane.id],
  });
  const index = rootBranchInsertIndex(doc, info.root.id, info.layer.activePaneId);
  postCommands(
    insertionCommands(
      {
        traitPipeId: info.root.id,
        parentId: info.root.id,
        index,
      },
      pane,
      pipe,
    ),
  );
  return pipe.id;
}

const shellHost: ShellHost = {
  kinds: ALL_PANE_KINDS,
  actions: ["add-pane", "add-pipe", "close-pane"],
  getDoc: () => handle?.layout.doc ?? null,
  dispatch: (commands) => postCommands(commands),
  addPane: (kind, options) => addPaneFromShell(kind, options),
  addPipe: (kind, options) => addPipeFromShell(kind, options),
  runAction: (actionId) => {
    if (!handle) return false;
    if (actionId === "add-pane") return addPaneFromShell(undefined) !== null;
    if (actionId === "add-pipe") return addPipeFromShell(undefined) !== null;
    if (actionId === "close-pane") {
      const active = activeLayerRoot(handle.layout.doc)?.layer.activePaneId;
      if (!active) return false;
      postCommand({ type: "remove-pane", paneId: active });
      return true;
    }
    return false;
  },
  closeAll: () => {
    if (!handle) return;
    const info = activeLayerRoot(handle.layout.doc);
    if (!info) return;
    postCommands(closePipeChildrenCommands(handle.layout.doc, info.root.id));
  },
};

const loadEditor: ShellEditorLoader = async (options) => {
  const { createCodeMirrorEditor } = await import("@niri-layout/dom/codemirror");
  return createCodeMirrorEditor(options);
};

const hooks = createDemoPaneHooks({
  i18n,
  shellStore: createMemoryShellStateStore(),
  shellHost,
  loadEditor,
  shouldLoadEditor: () => shellEditorMode === "auto",
  closePane: (paneId) => postCommand({ type: "remove-pane", paneId }),
  paneTypeLabel: (kind) => (i18n.has(`demo.panes.kinds.${kind}.label`) ? i18n.t(`demo.panes.kinds.${kind}.label`) : kind),
});

function addPaneToPipe(pipeId: NodeId): void {
  if (!handle) return;
  const doc = handle.layout.doc;
  const plan = planPaneInsertion(doc, { targetPipeId: pipeId });
  if (!plan) return;
  const pane = nextPane(resolveNewPaneKind(doc, pipeId));
  if (!pane) return;
  postCommands(insertionCommands(plan, pane));
}

function renamePipe(pipeId: NodeId): void {
  const pipe = handle?.layout.doc.nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return;
  const next = window.prompt(i18n.t("demo.dialogs.pipeName"), pipe.label ?? "");
  if (next === null) return;
  const label = next.trim();
  if (!label || label === pipe.label) return;
  postCommand({ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "label", value: label }] });
}

let modifierPreference = loadModifierPreference();

const interaction = {
  dragThreshold: 4,
  dragSource: "header" as const,
  resizeStep: 40,
  modifierKey: modifierPreference,
};

// Main window is the preference owner (localStorage + storage event); keep an
// already-open pop-out window/tab handle in sync without reloading it.
window.addEventListener("storage", (event) => {
  if (event.key !== MODIFIER_STORAGE_KEY && event.key !== null) return;
  modifierPreference = loadModifierPreference();
  handle?.controls.setModifierKey(modifierPreference);
});

mountPopoutPage(root, {
  geometry: { bounds: DEMO_BOUNDS },
  appearance: { i18n },
  interaction,
  hooks: {
    paneTypeRegistry: hooks.registry,
  },
  onDoc(doc) {
    shellEditorMode = resolveUiPreferences(doc).shellEditor;
  },
  callbacks: {
    onThemeChange(theme, mode) {
      applyDocumentTheme(theme, mode);
    },
    onDensityChange(density, mode) {
      applyDocumentDensity(density, mode);
    },
    onAddPane: ({ pipeId }) => addPaneToPipe(pipeId),
    onPipeRenameRequest: (pipeId) => renamePipe(pipeId),
  },
  onHandle(next) {
    handle = next;
    handle.controls.setModifierKey(modifierPreference);
  },
});
