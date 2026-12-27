import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createHistory,
  createLayout,
  isHiddenCommand,
  isHiddenId,
  stripHiddenFromDoc,
  validate,
  validateCommand,
  type Pane,
  type Pipe,
} from "@niri-layout/core";
import { seedDoc } from "../src/layoutDoc.ts";
import {
  DEMO_STATUS_LAYER_ID,
  DEMO_TOOLBAR_LAYER_ID,
  META_LAYERS_LAYER_ID,
  META_SETTINGS_LAYER_ID,
  ensureDemoMetaLayers,
} from "../src/metaLayers.ts";

describe("demo meta & chrome layers (Phase 4)", () => {
  test("ensureDemoMetaLayers adds non-hidden toolbar/status and hidden _layers/_settings without stealing activeLayerId", () => {
    const base = seedDoc();
    const withMeta = ensureDemoMetaLayers(base, { includeDemoChrome: true });

    expect(validate(withMeta)).toEqual({ ok: true, errors: [] });
    expect(withMeta.activeLayerId).toBe(base.activeLayerId);
    expect(withMeta.layers.map((layer) => layer.id)).toEqual([
      "workbench",
      "overlay",
      DEMO_TOOLBAR_LAYER_ID,
      DEMO_STATUS_LAYER_ID,
      META_LAYERS_LAYER_ID,
      META_SETTINGS_LAYER_ID,
    ]);

    // Demo chrome layers are non-hidden, camera-pinned, pointer-through, and protected.
    expect(isHiddenId(DEMO_TOOLBAR_LAYER_ID)).toBe(false);
    expect(isHiddenId(DEMO_STATUS_LAYER_ID)).toBe(false);
    expect((withMeta.nodes["toolbar-root"] as Pipe).ungroupable).toBe(false);
    expect((withMeta.nodes["toolbar-pane"] as Pane).closeable).toBe(false);
    expect((withMeta.nodes["status-root"] as Pipe).ungroupable).toBe(false);
    expect((withMeta.nodes["status-pane"] as Pane).closeable).toBe(false);

    // Hidden system layers start with `_` and use protected pipes/panes.
    expect(isHiddenId(META_LAYERS_LAYER_ID)).toBe(true);
    expect(isHiddenId(META_SETTINGS_LAYER_ID)).toBe(true);
    expect((withMeta.nodes["_layers-root"] as Pipe).ungroupable).toBe(false);
    expect((withMeta.nodes["_layers-pane"] as Pane).closeable).toBe(false);
    expect((withMeta.nodes["_settings"] as Pipe).ungroupable).toBe(false);
    expect((withMeta.nodes["_settings:tabs"] as Pane).closeable).toBe(false);

    // Protected panes cannot be removed.
    expect(validateCommand(withMeta, { type: "remove-pane", paneId: "_settings:tabs" })).toContain(
      "not closeable",
    );
    expect(validateCommand(withMeta, { type: "remove-pane", paneId: "toolbar-pane" })).toContain(
      "not closeable",
    );

    // Idempotent when called twice.
    expect(ensureDemoMetaLayers(withMeta, { includeDemoChrome: true })).toBe(withMeta);
  });

  test("stripHiddenFromDoc removes _layers/_settings while preserving non-hidden toolbar/status, and history syncHidden toggles tracking", () => {
    const withMeta = ensureDemoMetaLayers(seedDoc(), { includeDemoChrome: true });

    const stripped = stripHiddenFromDoc(withMeta);
    expect(validate(stripped)).toEqual({ ok: true, errors: [] });
    expect(stripped.layers.map((layer) => layer.id)).toEqual([
      "workbench",
      "overlay",
      DEMO_TOOLBAR_LAYER_ID,
      DEMO_STATUS_LAYER_ID,
    ]);

    // Default syncHidden=false: toggling _layers visibility does not push an undo step.
    const history = createHistory(withMeta);
    expect(history.syncHidden).toBe(false);
    const showLayersCmd = {
      type: "set-layer-visible" as const,
      layerId: META_LAYERS_LAYER_ID,
      visible: true,
    };
    expect(isHiddenCommand(withMeta, showLayersCmd)).toBe(true);
    expect(history.apply(showLayersCmd)).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.doc.layers.find((l) => l.id === META_LAYERS_LAYER_ID)?.visible).toBeUndefined();

    // Enabling syncHidden=true records _layers mutations in undo/redo.
    history.setSyncHidden(true);
    expect(
      history.apply({
        type: "set-layer-opacity",
        layerId: META_LAYERS_LAYER_ID,
        opacity: 0.6,
      }),
    ).toBe(true);
    expect(history.canUndo).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.doc.layers.find((l) => l.id === META_LAYERS_LAYER_ID)?.opacity).toBeUndefined();

    // Applying a non-hidden command on toolbar works normally.
    const hideToolbar = applyCommand(withMeta, {
      type: "set-layer-visible",
      layerId: DEMO_TOOLBAR_LAYER_ID,
      visible: false,
    });
    expect(hideToolbar.layers.find((l) => l.id === DEMO_TOOLBAR_LAYER_ID)?.visible).toBe(false);
  });
});

describe("demo meta layer ensure options", () => {
  test("supports localized labels, open-state visibility, and never duplicates imported layers/nodes", () => {
    const custom = createLayout({
      activeLayerId: "workbench",
      layers: [
        {
          id: "workbench",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", title: "Pane" }],
          },
        },
      ],
    });
    const ensured = ensureDemoMetaLayers(custom, {
      includeDemoChrome: true,
      layersOpen: true,
      settingsOpen: true,
      labels: {
        toolbarName: "工具栏",
        statusName: "状态栏",
        layersName: "图层",
        settingsName: "设置",
        settingsTabs: [{ id: "tabs", label: "标签页" }],
      },
    });
    expect(validate(ensured)).toEqual({ ok: true, errors: [] });
    expect(ensured.layers.map((layer) => layer.id)).toEqual([
      "workbench",
      DEMO_TOOLBAR_LAYER_ID,
      DEMO_STATUS_LAYER_ID,
      META_LAYERS_LAYER_ID,
      META_SETTINGS_LAYER_ID,
    ]);
    expect(ensured.layers.find((layer) => layer.id === DEMO_TOOLBAR_LAYER_ID)?.name).toBe("工具栏");
    expect(ensured.layers.find((layer) => layer.id === META_LAYERS_LAYER_ID)?.visible).toBeUndefined();
    expect(ensured.layers.find((layer) => layer.id === META_SETTINGS_LAYER_ID)?.visible).toBeUndefined();
    expect((ensured.nodes["_settings"] as Pipe).children).toEqual(["_settings:tabs"]);
    // Calling again with different labels/open flags is idempotent and keeps existing nodes.
    expect(
      ensureDemoMetaLayers(ensured, {
        includeDemoChrome: true,
        layersOpen: false,
        settingsOpen: false,
        labels: { toolbarName: "Other" },
      }),
    ).toBe(ensured);
  });

  test("import-style ensure adds only missing hidden meta layers after imported non-hidden layers", () => {
    const withToolbar = ensureDemoMetaLayers(seedDoc(), {
      includeDemoChrome: true,
      labels: { toolbarName: "My toolbar", statusName: "My status" },
    });
    const withoutHidden = stripHiddenFromDoc(withToolbar);
    const ensured = ensureDemoMetaLayers(withoutHidden, { includeDemoChrome: false });
    expect(ensured.layers.map((layer) => layer.id)).toEqual([
      "workbench",
      "overlay",
      DEMO_TOOLBAR_LAYER_ID,
      DEMO_STATUS_LAYER_ID,
      META_LAYERS_LAYER_ID,
      META_SETTINGS_LAYER_ID,
    ]);
    expect(ensured.layers.find((layer) => layer.id === DEMO_TOOLBAR_LAYER_ID)?.name).toBe("My toolbar");
    expect(ensured.layers.find((layer) => layer.id === META_LAYERS_LAYER_ID)?.visible).toBe(false);
    expect(ensured.layers.find((layer) => layer.id === META_SETTINGS_LAYER_ID)?.visible).toBe(false);
    expect(ensured.nodes["toolbar-root"]).toEqual(withToolbar.nodes["toolbar-root"]);
  });
});
