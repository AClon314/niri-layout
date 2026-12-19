/**
 * Demo-only floating-window bootstrap, explicit sample loader and overlay chrome.
 * The floating document lives outside `LayoutDoc` and persists under its own
 * localStorage key. User windows use `float-N` ids; the optional demo samples
 * use `demo-float-N` so they never seed or collide with a user's own windows.
 */
import {
  applyFloatingCommands,
  emptyFloatingDoc,
  type FloatingCommand,
  deserializeFloatingDoc,
  serializeFloatingDoc,
  type FloatingDoc,
  type FloatingWindow,
  type FloatingWindowId,
} from "@niri-layout/floating";
import { applyCommand, getLayer, type LayoutDoc, type Pane } from "@niri-layout/core";
import {
  ALL_PANE_KINDS,
  STORAGE_KEY,
  renderPaneContent,
  type PaneKind,
} from "./layoutDoc.ts";

export const FLOATING_STORAGE_KEY = `${STORAGE_KEY}/floating`;
const DEMO_FLOATING_WINDOW_PREFIX = "demo-float-";

/** Explicitly loadable samples: never seeded into a fresh workspace. */
function demoFloatingWindows(): FloatingWindow[] {
  return [
    {
      id: `${DEMO_FLOATING_WINDOW_PREFIX}1`,
      title: "graph · floating call graph",
      paneType: "graph",
      bounds: { x: 170, y: 110, width: 380, height: 260 },
    },
    {
      id: `${DEMO_FLOATING_WINDOW_PREFIX}2`,
      title: "list · floating symbols",
      paneType: "list",
      bounds: { x: 570, y: 220, width: 340, height: 240 },
    },
  ];
}


/** Add only missing demo samples; existing user windows stay untouched. */
export function demoFloatingCommands(doc: FloatingDoc): FloatingCommand[] {
  const present = new Set(doc.windows.map((window) => window.id));
  return demoFloatingWindows()
    .filter((window) => !present.has(window.id))
    .map((window): FloatingCommand => ({ type: "add-window", window }));
}

export interface FloatingWindowSummary {
  total: number;
  minimized: number;
  focusedId: FloatingWindowId | null;
}

/** Counts drive toolbar discoverability after reload without changing the doc. */
export function floatingWindowSummary(doc: FloatingDoc): FloatingWindowSummary {
  let minimized = 0;
  for (const window of doc.windows) {
    if (window.state === "minimized") minimized += 1;
  }
  return { total: doc.windows.length, minimized, focusedId: doc.focusedId };
}

export interface FloatingBoot {
  doc: FloatingDoc;
  errors: string[];
  restored: boolean;
}

export function bootFloatingDoc(): FloatingBoot {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(FLOATING_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === null) {
    return { doc: emptyFloatingDoc(), errors: [], restored: false };
  }
  const { doc, errors } = deserializeFloatingDoc(raw);
  if (errors.some((error) => error.startsWith("parse:"))) {
    return { doc: emptyFloatingDoc(), errors, restored: false };
  }
  return { doc, errors, restored: true };
}

/** 独立浮窗不随布局重置。只有 detached 层可交给浮窗管理和关闭。 */
export function orphanWindowCommands(doc: LayoutDoc, floating: FloatingDoc): FloatingCommand[] {
  const commands: FloatingCommand[] = [];
  for (const window of floating.windows) {
    const id = window.paneRef?.layerId;
    if (id && !getLayer(doc, id)?.detached) {
      commands.push({ type: "remove-window", windowId: window.id });
    }
  }
  return commands;
}

/** 刷新和导入共用：仍由浮窗承载的层不应同时出现在主工作区。 */
export function restoreWorkspace(doc: LayoutDoc, floating: FloatingDoc) {
  const commands = orphanWindowCommands(doc, floating);
  const windows = applyFloatingCommands(floating, commands).doc;
  const owned = new Set(windows.windows.map((window) => window.paneRef?.layerId));
  let reattachedLayers = 0;
  for (const layer of doc.layers) {
    if (!layer.detached || owned.has(layer.id)) continue;
    doc = applyCommand(doc, { type: "set-layer-detached", layerId: layer.id, detached: false });
    reattachedLayers++;
  }
  return { doc, floating: windows, reattachedLayers };
}

export function saveFloatingDoc(doc: FloatingDoc): void {
  try {
    window.localStorage.setItem(FLOATING_STORAGE_KEY, serializeFloatingDoc(doc));
  } catch {
    // Storage can be disabled or full; the demo keeps working in memory.
  }
}

export function renderFloatingDemoWindow(
  windowId: FloatingWindowId,
  slot: HTMLElement,
  window: FloatingWindow,
): void | (() => void) {
  const requested = window.paneType;
  const kind: PaneKind =
    requested && ALL_PANE_KINDS.includes(requested as PaneKind)
      ? (requested as PaneKind)
      : "list";
  const pane: Pane = {
    kind: "pane",
    id: windowId,
    title: window.title ?? windowId,
    paneType: kind,
  };
  return renderPaneContent(pane, slot, slot);
}

export interface FloatingEmptyStateLabels {
  title: string;
  body: string;
  loadDemo: string;
  loadDemoHint: string;
  close: string;
}

export interface FloatingEmptyStateOptions {
  labels(): FloatingEmptyStateLabels;
  onLoadDemo(): void;
  onClose(): void;
}

export interface FloatingEmptyStateHandle {
  readonly element: HTMLElement;
  update(doc: FloatingDoc): void;
}

/** Empty-overlay call to action; stays hidden while any window exists. */
export function mountFloatingEmptyState(
  overlay: HTMLElement,
  options: FloatingEmptyStateOptions,
): FloatingEmptyStateHandle {
  const ownerDocument = overlay.ownerDocument;
  const root = ownerDocument.createElement("div");
  root.className = "nl-floating-empty";
  root.dataset.nlPart = "floating-empty";
  root.setAttribute("role", "region");
  root.hidden = true;
  const card = ownerDocument.createElement("div");
  card.className = "nl-floating-empty-card";
  const close = ownerDocument.createElement("button");
  close.type = "button";
  close.className = "nl-floating-empty-close";
  close.dataset.floatingEmptyClose = "true";
  close.textContent = "×";
  close.addEventListener("click", () => options.onClose());
  const title = ownerDocument.createElement("h2");
  title.className = "nl-floating-empty-title";
  const body = ownerDocument.createElement("p");
  body.className = "nl-floating-empty-body";
  const button = ownerDocument.createElement("button");
  button.type = "button";
  button.className = "btn btn-primary nl-floating-empty-load";
  button.dataset.floatingLoadDemo = "true";
  button.addEventListener("click", () => options.onLoadDemo());
  card.append(close, title, body, button);
  root.append(card);
  overlay.append(root);

  return {
    element: root,
    update(doc) {
      const empty = doc.windows.length === 0;
      root.hidden = !empty;
      if (!empty) return;
      const labels = options.labels();
      title.textContent = labels.title;
      body.textContent = labels.body;
      button.textContent = labels.loadDemo;
      button.title = labels.loadDemoHint;
      button.setAttribute("aria-label", labels.loadDemo);
      close.title = labels.close;
      close.setAttribute("aria-label", labels.close);
      root.setAttribute("aria-label", labels.title);
    },
  };
}
