import { describe, expect, test } from "bun:test";
import { createLayout, isLayerVisible, resolveUiPreferences } from "@niri-layout/core";
import { createDemoHistory } from "../src/demoHistory.ts";

function seed() {
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "p",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{ kind: "pane", id: "p", title: "P" }],
        },
      },
    ],
  });
}

describe("DemoHistory UI preferences", () => {
  test("set-ui-preferences is neutral: no undo entry and redo survives", () => {
    const history = createDemoHistory(seed());
    const added = history.apply({
      type: "insert-pane",
      parentId: "root",
      pane: { id: "q", kind: "pane", title: "Q" },
    });
    expect(added).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.canRedo).toBe(true);

    const uiChanged = history.apply({
      type: "set-ui-preferences",
      patch: { theme: "night", density: "compact" },
    });
    expect(uiChanged).toBe(true);
    expect(history.entries).toHaveLength(0);
    expect(history.canRedo).toBe(true);
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      density: "compact",
    });

    // Redo replays the layout edit but keeps the current UI preferences.
    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.q).toBeDefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      density: "compact",
    });
    expect(history.entries).toHaveLength(1);
  });

  test("undo, redo and discardLast preserve the current UI preferences", () => {
    const history = createDemoHistory(seed());
    history.apply({ type: "set-ui-preferences", patch: { theme: "warm", flush: true } });
    history.apply({
      type: "insert-pane",
      parentId: "root",
      pane: { id: "q", kind: "pane", title: "Q" },
    });
    history.apply({ type: "set-ui-preferences", patch: { theme: "night", dragPreview: "element" } });
    expect(history.entries).toHaveLength(1);

    expect(history.undo()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      flush: true,
      dragPreview: "element",
    });

    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.q).toBeDefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      flush: true,
      dragPreview: "element",
    });

    history.apply({ type: "set-ui-preferences", patch: { density: "touch" } });
    expect(history.discardLast()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      flush: true,
      dragPreview: "element",
      density: "touch",
    });
  });

  test("batches keep neutral UI commands out of undo entries but apply them", () => {
    const history = createDemoHistory(seed());
    expect(
      history.applyBatch([
        { type: "set-ui-preferences", patch: { theme: "day" } },
        {
          type: "insert-pane",
          parentId: "root",
          pane: { id: "q", kind: "pane", title: "Q" },
        },
      ]),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]?.commands?.map((command) => command.type)).toEqual([
      "insert-pane",
    ]);
    expect(resolveUiPreferences(history.doc).theme).toBe("day");

    expect(history.undo()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(resolveUiPreferences(history.doc).theme).toBe("day");

    // A neutral-only batch leaves history and future untouched.
    history.apply({ type: "set-ui-preferences", patch: { theme: "warm" } });
    expect(history.canRedo).toBe(true);
    expect(history.applyBatch([{ type: "set-ui-preferences", patch: { density: "compact" } }])).toBe(true);
    expect(history.canRedo).toBe(true);
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "warm",
      density: "compact",
    });
  });

})

describe("DemoHistory hidden entity syncHidden", () => {
  function metaSeed() {
    return createLayout({
      activeLayerId: "L",
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", title: "P" }],
          },
        },
        {
          id: "_sys",
          visible: false,
          root: {
            kind: "pipe",
            id: "_sys-root",
            flowAxis: "x",
            label: "System",
            children: [{ kind: "pane", id: "_sys:p", title: "Sys", closeable: false }],
          },
        },
      ],
    });
  }

  test("syncHidden defaults off: hidden commands apply without undo/redo clearing and undo/redo/discard preserve hidden entities", () => {
    const history = createDemoHistory(metaSeed());
    expect(history.syncHidden).toBe(false);

    expect(
      history.apply({
        type: "insert-pane",
        parentId: "root",
        pane: { id: "q", kind: "pane", title: "Q" },
      }),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.canRedo).toBe(true);
    expect(history.entries).toHaveLength(0);

    // Hidden-only command applies and does not clear redo.
    expect(
      history.apply({ type: "set-layer-visible", layerId: "_sys", visible: true }),
    ).toBe(true);
    expect(history.entries).toHaveLength(0);
    expect(history.canRedo).toBe(true);
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(true);

    // Hidden-only batch is also applied neutrally.
    expect(
      history.applyBatch([
        { type: "set-layer-opacity", layerId: "_sys", opacity: 0.5 },
        { type: "set-layer-name", layerId: "_sys", name: "System overlay" },
      ]),
    ).toBe(true);
    expect(history.entries).toHaveLength(0);
    expect(history.canRedo).toBe(true);

    // Redo structural command keeps current hidden entity state.
    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.q).toBeDefined();
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(true);
    expect(history.doc.layers.find((layer) => layer.id === "_sys")?.opacity).toBe(0.5);

    // Undo also preserves hidden state instead of restoring stale hidden fields.
    expect(history.undo()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(true);
    expect(history.doc.layers.find((layer) => layer.id === "_sys")?.opacity).toBe(0.5);

    // discardLast restores before-state but keeps current hidden entities.
    expect(history.redo()).toBe(true);
    expect(history.discardLast()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(true);
  });

  test("setSyncHidden(true) records hidden commands, batches, and rolls them back with undo/discardLast", () => {
    const history = createDemoHistory(metaSeed(), { syncHidden: true });
    expect(history.syncHidden).toBe(true);

    expect(
      history.apply({ type: "set-layer-visible", layerId: "_sys", visible: true }),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(true);
    expect(history.undo()).toBe(true);
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(false);
    expect(history.redo()).toBe(true);
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(true);
    expect(history.discardLast()).toBe(true);
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(false);

    // Mixed batch records hidden and visible commands as one step.
    expect(
      history.applyBatch([
        { type: "set-layer-visible", layerId: "_sys", visible: true },
        {
          type: "insert-pane",
          parentId: "root",
          pane: { id: "q", kind: "pane", title: "Q" },
        },
      ]),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(isLayerVisible(history.doc.layers.find((layer) => layer.id === "_sys")!)).toBe(false);
  });
})
