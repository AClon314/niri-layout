/**
 * Self-hosted meta & demo chrome layers for the web demo (Phase 4).
 *
 * - `_layers` (hidden `_` prefix): camera-pinned (`follow: false`) system layer
 *   backing the `#layers` manager panel (`ungroupable: false`, `closeable: false`).
 * - `_settings` (hidden `_` prefix): camera-pinned system layer holding the
 *   protected `_settings` pipe (`ungroupable: false`) and its `closeable: false`
 *   tab panes.
 * - `toolbar` & `status` (non-hidden demo layers): camera-pinned demo chrome
 *   layers synced bidirectionally with `<header class="toolbar">` and
 *   `<footer class="status">`.
 */
import {
  applyCommand,
  createPane,
  createPipe,
  isHiddenId,
  validateCommand,
  type Layer,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
} from "@niri-layout/core";

export const META_LAYERS_LAYER_ID: LayerId = "_layers";
export const META_SETTINGS_LAYER_ID: LayerId = "_settings";
export const DEMO_TOOLBAR_LAYER_ID: LayerId = "toolbar";
export const DEMO_STATUS_LAYER_ID: LayerId = "status";

export const HOST_CHROME_LAYER_IDS: ReadonlySet<LayerId> = new Set([
  META_LAYERS_LAYER_ID,
  META_SETTINGS_LAYER_ID,
  DEMO_TOOLBAR_LAYER_ID,
  DEMO_STATUS_LAYER_ID,
]);

export interface MetaLayerLabels {
  toolbarName?: string;
  statusName?: string;
  layersName?: string;
  settingsName?: string;
  settingsTabs?: ReadonlyArray<{ id: string; label: string }>;
}

export interface EnsureDemoMetaLayersOptions {
  /** Include non-hidden `toolbar` & `status` demo chrome layers (true for demo seeds). */
  includeDemoChrome?: boolean;
  /** Whether `#layers` panel is currently open (syncs `_layers.visible`). */
  layersOpen?: boolean;
  /** Whether a pipe settings panel is currently open (syncs `_settings.visible`). */
  settingsOpen?: boolean;
  labels?: MetaLayerLabels;
}

function defaultSettingsTabs(): ReadonlyArray<{ id: string; label: string }> {
  return [
    { id: "tabs", label: "Tabs" },
    { id: "layers", label: "Layers" },
    { id: "fields", label: "Preferences" },
    { id: "keys", label: "Keys" },
    { id: "json", label: "Import / Export" },
    { id: "history", label: "History" },
  ];
}

function insertIfMissing(
  doc: LayoutDoc,
  layer: Layer,
  nodes: Record<NodeId, LayoutNode>,
  index?: number,
): LayoutDoc {
  if (doc.layers.some((item) => item.id === layer.id)) return doc;
  if (Object.keys(nodes).some((id) => doc.nodes[id] !== undefined)) return doc;
  const cmd: LayoutCommand = {
    type: "insert-layer",
    layer,
    nodes,
    ...(index !== undefined ? { index } : {}),
  };
  if (validateCommand(doc, cmd) !== null) return doc;
  return applyCommand(doc, cmd);
}

/**
 * Return a valid `LayoutDoc` containing the demo's self-hosted chrome & hidden
 * meta layers without mutating `doc` or stealing `activeLayerId`.
 */
export function ensureDemoMetaLayers(
  doc: LayoutDoc,
  options: EnsureDemoMetaLayersOptions = {},
): LayoutDoc {
  const labels = options.labels ?? {};
  let next = doc;

  if (options.includeDemoChrome) {
    // Insert non-hidden demo chrome layers before any trailing `_` hidden layers.
    const firstHiddenIdx = next.layers.findIndex((layer) => isHiddenId(layer.id));
    const insertIdx = firstHiddenIdx >= 0 ? firstHiddenIdx : next.layers.length;

    const toolbarPane = createPane({
      id: "toolbar-pane",
      title: labels.toolbarName ?? "Toolbar",
      paneType: "demo-toolbar",
      closeable: false,
    });
    const toolbarRoot = createPipe({
      id: "toolbar-root",
      flowAxis: "x",
      label: labels.toolbarName ?? "Toolbar",
      ungroupable: false,
      children: [toolbarPane.id],
    });
    const beforeToolbar = next;
    next = insertIfMissing(
      next,
      {
        id: DEMO_TOOLBAR_LAYER_ID,
        rootId: toolbarRoot.id,
        activePaneId: toolbarPane.id,
        name: labels.toolbarName ?? "Toolbar",
        follow: false,
        pointerEvents: "none",
      },
      { [toolbarRoot.id]: toolbarRoot, [toolbarPane.id]: toolbarPane },
      insertIdx,
    );

    const statusIdx =
      next !== beforeToolbar ? insertIdx + 1 : firstHiddenIdx >= 0 ? firstHiddenIdx : next.layers.length;
    const statusPane = createPane({
      id: "status-pane",
      title: labels.statusName ?? "Status bar",
      paneType: "demo-status",
      closeable: false,
    });
    const statusRoot = createPipe({
      id: "status-root",
      flowAxis: "x",
      label: labels.statusName ?? "Status bar",
      ungroupable: false,
      children: [statusPane.id],
    });
    next = insertIfMissing(
      next,
      {
        id: DEMO_STATUS_LAYER_ID,
        rootId: statusRoot.id,
        activePaneId: statusPane.id,
        name: labels.statusName ?? "Status bar",
        follow: false,
        pointerEvents: "none",
      },
      { [statusRoot.id]: statusRoot, [statusPane.id]: statusPane },
      statusIdx,
    );
  }

  // Hidden `_layers` layer (Layers manager HUD).
  const layersPane = createPane({
    id: "_layers-pane",
    title: labels.layersName ?? "Layers",
    paneType: "meta-layers",
    closeable: false,
  });
  const layersRoot = createPipe({
    id: "_layers-root",
    flowAxis: "y",
    label: labels.layersName ?? "Layers",
    ungroupable: false,
    children: [layersPane.id],
  });
  next = insertIfMissing(
    next,
    {
      id: META_LAYERS_LAYER_ID,
      rootId: layersRoot.id,
      activePaneId: layersPane.id,
      name: labels.layersName ?? "Layers",
      follow: false,
      pointerEvents: "none",
      ...(options.layersOpen ? {} : { visible: false as const }),
    },
    { [layersRoot.id]: layersRoot, [layersPane.id]: layersPane },
  );

  // Hidden `_settings` layer (unified protected settings pipe model built
  // directly from core factories: `_settings` pipe with `_settings:<tab>` panes).
  const settingsTabs = labels.settingsTabs ?? defaultSettingsTabs();
  const settingsPanes = settingsTabs.map((tab) =>
    createPane({
      id: `_settings:${tab.id}`,
      title: tab.label,
      paneType: `settings:${tab.id}`,
      closeable: false,
    }),
  );
  const settingsPipe = createPipe({
    id: "_settings",
    flowAxis: "y",
    label: labels.settingsName ?? "Settings",
    flow: "scroll",
    stripPosition: "bottom",
    ungroupable: false,
    children: settingsPanes.map((pane) => pane.id),
  });
  const settingsNodes: Record<NodeId, LayoutNode> = {
    [settingsPipe.id]: settingsPipe,
  };
  for (const pane of settingsPanes) settingsNodes[pane.id] = pane;
  next = insertIfMissing(
    next,
    {
      id: META_SETTINGS_LAYER_ID,
      rootId: settingsPipe.id,
      activePaneId: settingsPanes[0]?.id ?? null,
      name: labels.settingsName ?? "Settings",
      follow: false,
      pointerEvents: "none",
      ...(options.settingsOpen ? {} : { visible: false as const }),
    },
    settingsNodes,
  );

  return next;
}
