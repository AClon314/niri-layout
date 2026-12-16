/**
 * Pop-out entry page: mounts one layer (the overlay) in its own document.
 *
 * `mountPopoutPage` requests the layer's slice of the doc from the main window
 * over a BroadcastChannel, forwards renderer commands back, and tells the main
 * window `bye` on unload. This file only supplies the demo's shared pane
 * renderer, bounds/interactions and the strip "+" helper.
 */
import type { LayoutCommand, NodeId, Pane } from "@niri-layout/core";
import {
  mountPopoutPage,
  type DensityMode,
  type DensityName,
  type LayoutHandle,
  type ThemeMode,
  type ThemeName,
} from "@niri-layout/dom";
import {
  DEMO_BOUNDS,
  nextPane,
  paneClassOf,
  renderPaneContent,
} from "./layoutDoc.ts";
import { createAppI18n, loadLocale, syncDocumentLocale } from "./i18n.ts";

const root = document.getElementById("root");
if (!(root instanceof HTMLElement)) throw new Error("popout: missing #root");
const i18n = createAppI18n(loadLocale());
syncDocumentLocale(i18n);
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

function newPane(): Pane {
  for (;;) {
    paneSeq += 1;
    const pane = nextPane(paneSeq, (id) => Boolean(handle?.doc.nodes[id]));
    if (!handle || !(pane.id in handle.doc.nodes)) return pane;
  }
}

function postCommand(command: LayoutCommand): void {
  if (!channel) return;
  bridge ??= new BroadcastChannel(`niri-layout:${channel}`);
  bridge.postMessage({ t: "command", cmd: command });
}

/** The group strip "+" in a pop-out asks main to insert a pane into that pipe. */
function addPaneToPipe(pipeId: NodeId): void {
  if (!handle) return;
  const pipe = handle.doc.nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return;
  const pane = newPane();
  postCommand({
    type: "insert-pane",
    pane,
    parentId: pipeId,
    index: pipe.children.length,
  });
  postCommand({ type: "focus-pane", paneId: pane.id });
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
  renderPane: renderPaneContent,
  paneClass: paneClassOf,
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
