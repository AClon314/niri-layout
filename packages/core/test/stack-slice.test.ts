import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { validate as validateFull } from "../src/index.ts";
import {
  applyStackCommand,
  applyStackCommands,
  computeStageGeometry,
  createStackHistory,
  createStackLayerManagerDataSource,
  createStackLayout,
  createStack,
  createPane,
  isPaneNode,
  isStackNode,
  planDeleteStackLayer,
  planDuplicateStackLayer,
  planNewStackLayer,
  planStackLayerAction,
  validateStackCommand,
  validateStackLayoutDoc,
  type LayoutDoc,
  type StackCommand,
} from "../src/stack/index.ts";

function baseDoc(): LayoutDoc {
  return createStackLayout({
    activeLayerId: "L2",
    layers: [
      {
        id: "L1",
        name: "Base",
        world: { x: 10, y: 20 },
        root: {
          kind: "stack",
          id: "s1",
          label: "Base Stack",
          items: [{ id: "i0", name: "Base Pane", node: { kind: "pane", id: "p1", title: "P1" } }],
        },
      },
      {
        id: "L2",
        name: "Group",
        world: { x: 40, y: 60 },
        root: {
          kind: "stack",
          id: "s2",
          label: "Main",
          items: [
            {
              id: "i-a",
              name: "Alpha",
              world: { x: 4, y: 6 },
              node: { kind: "pane", id: "p2", title: "P2" },
            },
            {
              id: "i-b",
              name: "Beta",
              follow: false,
              node: {
                kind: "stack",
                id: "s2b",
                label: "Nested",
                items: [{ id: "i-c", node: { kind: "pane", id: "p3", title: "P3" } }],
              },
            },
          ],
        },
      },
    ],
  });
}

describe("@niri-layout/core/stack slice", () => {
  test("createStackLayout builds pure stack/pane docs compatible with full validate", () => {
    const doc = createStackLayout({
      activeLayerId: "L2",
      ui: { theme: "warm", density: "compact" },
      layers: [
        {
          id: "L1",
          name: "Base",
          world: { x: 10, y: 20 },
          opacity: 0.75,
          root: {
            kind: "stack",
            id: "s1",
            label: "Base Group",
            activeItemId: "i1",
            items: [
              { id: "i1", name: "First", node: { kind: "pane", id: "p1", title: "P1" } },
              {
                id: "i2",
                name: "Nested",
                window: { width: 320, height: 180, state: "maximized" },
                node: {
                  kind: "stack",
                  id: "s1b",
                  items: [{ id: "i1b", node: { kind: "pane", id: "p2", title: "P2" } }],
                },
              },
              { id: "i-extra", node: { kind: "pane", id: "extra", title: "Extra" } },
            ],
          },
        },
        {
          id: "L2",
          name: "Top",
          root: {
            kind: "stack",
            id: "s2",
            items: [{ id: "i2", node: { kind: "pane", id: "p3", title: "P3" } }],
          },
          activePaneId: "p3",
        },
      ],
    });
    expect(doc.version).toBe("0.1.0");
    expect(doc.layers.map((layer) => layer.id)).toEqual(["L1", "L2"]);
    expect(doc.layers[0]!.name).toBe("Base");
    expect(doc.layers[0]!.opacity).toBe(0.75);
    expect(doc.nodes.s1?.kind).toBe("stack");
    expect(doc.nodes.s1b?.kind).toBe("stack");
    expect(doc.nodes.p1?.kind).toBe("pane");
    expect(doc.activeLayerId).toBe("L2");
    expect(doc.ui).toEqual({ theme: "warm", density: "compact" });
    expect(validateFull(doc).errors).toEqual([]);
    expect(validateStackLayoutDoc(doc)).toEqual({ ok: true, errors: [] });
    expect(doc.nodes.extra?.kind).toBe("pane");
    expect(doc.nodes.s2?.kind).toBe("stack");

    const bare = createStackLayout();
    expect(bare.layers).toHaveLength(1);
    expect(bare.layers[0]!.rootId).toBeTruthy();
    expect(validateFull(bare).errors).toEqual([]);
  });

  test("focusPane works on a naked Pane root and keeps active layer interactive", () => {
    const doc = createStackLayout({
      activeLayerId: "L1",
      layers: [
        { id: "L1", root: { kind: "pane", id: "p1", title: "P1" } },
        { id: "L2", root: { kind: "pane", id: "p2", title: "P2" } },
      ],
    });
    const cmd: StackCommand = { type: "focusPane", paneId: "p2" };
    expect(validateStackCommand(doc, cmd)).toBeNull();
    const next = applyStackCommand(doc, cmd);
    expect(next).not.toBe(doc);
    expect(next.layers.find((layer) => layer.id === "L2")?.activePaneId).toBe("p2");
    expect(next.activeLayerId).toBe("L2");
    expect(validateStackLayoutDoc(next)).toEqual({ ok: true, errors: [] });

    const activePaneClick: StackCommand = { type: "focusPane", paneId: "p2" };
    expect(applyStackCommand(next, activePaneClick)).toBe(next);
    expect(validateStackCommand(next, { type: "focusPane", paneId: "missing" })).toContain(
      "unknown pane",
    );

    // A pointer-through naked pane layer updates its own activePaneId but
    // never becomes activeLayerId.
    const through = createStackLayout({
      activeLayerId: "L1",
      layers: [
        { id: "L1", root: { kind: "pane", id: "p1" } },
        { id: "L2", root: { kind: "pane", id: "p2" }, pointerEvents: "none", activePaneId: null },
      ],
    });
    const throughNext = applyStackCommand(through, { type: "focusPane", paneId: "p2" });
    expect(throughNext.layers[1]!.activePaneId).toBe("p2");
    expect(throughNext.activeLayerId).toBe("L1");
  });

  test("window layer normal/min/max transitions and last interactive layer protection", () => {
    const doc = createStackLayout({
      activeLayerId: "W",
      layers: [
        {
          id: "W",
          name: "Float",
          world: { x: 30, y: 40 },
          window: { width: 400, height: 300 },
          root: {
            kind: "stack",
            id: "sw",
            items: [{ id: "sw-i", node: { kind: "pane", id: "pw", title: "Window" } }],
          },
        },
      ],
    });
    // Single interactive window cannot be minimized or removed.
    expect(
      validateStackCommand(doc, { type: "setLayerWindowState", layerId: "W", state: "minimized" }),
    ).toContain("no interactive");
    expect(validateStackCommand(doc, { type: "removeLayer", layerId: "W" })).toContain(
      "at least one layer",
    );
    expect(validateStackCommand(doc, { type: "setLayerVisible", layerId: "W", visible: false })).toContain(
      "interactive live",
    );
    expect(
      validateStackCommand(doc, { type: "setLayerPointerEvents", layerId: "W", pointerEvents: "none" }),
    ).toContain("interactive live");

    const maximized = applyStackCommand(doc, {
      type: "setLayerWindowState",
      layerId: "W",
      state: "maximized",
    });
    expect(maximized.layers[0]!.window).toEqual({
      width: 400,
      height: 300,
      state: "maximized",
    });
    expect(validateFull(maximized).errors).toEqual([]);
    const normal = applyStackCommand(maximized, {
      type: "setLayerWindowState",
      layerId: "W",
      state: "normal",
    });
    expect(normal.layers[0]!.window).toEqual({ width: 400, height: 300 });
    const resized = applyStackCommand(normal, {
      type: "setLayerWindow",
      layerId: "W",
      window: { width: 520, height: 360 },
    });
    expect(resized.layers[0]!.window).toEqual({ width: 520, height: 360 });
    const cleared = applyStackCommand(resized, {
      type: "setLayerWindow",
      layerId: "W",
      window: null,
    });
    expect(cleared.layers[0]!.window).toBeUndefined();
    expect(validateFull(cleared).errors).toEqual([]);

    expect(
      validateStackCommand(doc, {
        type: "setLayerWindow",
        layerId: "W",
        window: { width: 0, height: 100 },
      }),
    ).not.toBeNull();
    const invalid = { type: "setLayerWindow", layerId: "W", window: { width: -1, height: 10 } } as unknown as StackCommand;
    expect(applyStackCommand(doc, invalid)).toBe(doc);

    // With a second layer, minimizing the active window falls back to the base layer.
    const multi = createStackLayout({
      activeLayerId: "W",
      layers: [
        {
          id: "Base",
          root: { kind: "stack", id: "sb", items: [{ id: "sb-i", node: { kind: "pane", id: "pb" } }] },
        },
        {
          id: "W",
          window: { width: 300, height: 200 },
          root: { kind: "stack", id: "sw", items: [{ id: "sw-i", node: { kind: "pane", id: "pw" } }] },
        },
      ],
    });
    const minimized = applyStackCommand(multi, {
      type: "setLayerWindowState",
      layerId: "W",
      state: "minimized",
    });
    expect(minimized.layers[1]!.window).toEqual({
      width: 300,
      height: 200,
      state: "minimized",
    });
    expect(minimized.activeLayerId).toBe("Base");
    expect(validateFull(minimized).errors).toEqual([]);
    // Focus on minimized window is rejected.
    expect(validateStackCommand(minimized, { type: "focusLayer", layerId: "W" })).toContain(
      "hidden or detached or minimized",
    );
  });

  test("StackNode nesting, group/ungroup, overlay stack and cycle rejection", () => {
    const doc = createStackLayout({
      activeLayerId: "L2",
      layers: [
        {
          id: "L1",
          name: "One",
          root: {
            kind: "stack",
            id: "r1",
            items: [{ id: "r1i", node: { kind: "pane", id: "p1" } }],
          },
        },
        {
          id: "L2",
          name: "Two",
          root: {
            kind: "stack",
            id: "r2",
            items: [{ id: "r2i", node: { kind: "pane", id: "p2" } }],
          },
        },
      ],
    });
    const group: StackCommand = {
      type: "groupLayers",
      layerIds: ["L1", "L2"],
      groupLayerId: "G",
      stackId: "SG",
      name: "Grouped",
    };
    expect(validateStackCommand(doc, group)).toBeNull();
    const grouped = applyStackCommand(doc, group);
    expect(grouped.layers.map((layer) => layer.id)).toEqual(["G"]);
    expect(grouped.layers[0]!.name).toBe("Grouped");
    const stack = grouped.nodes.SG;
    expect(stack?.kind).toBe("stack");
    if (stack && isStackNode(stack)) {
      expect(stack.items.map((item) => item.id)).toEqual(["L1", "L2"]);
    }
    expect(validateFull(grouped).errors).toEqual([]);

    const ungrouped = applyStackCommand(grouped, { type: "ungroupLayers", layerId: "G" });
    expect(ungrouped.layers.map((layer) => layer.id)).toEqual(["L1", "L2"]);
    expect(validateFull(ungrouped).errors).toEqual([]);

    // Overlay stack on pane.
    const overlayStack = createStack("ov", [
      { id: "ov-item", nodeId: "ov-pane", name: "Overlay" },
    ], { label: "Overlay" });
    const withOverlay = applyStackCommand(ungrouped, {
      type: "insertStack",
      parentId: "p1",
      stack: overlayStack,
      nodes: { "ov-pane": createPane({ id: "ov-pane", title: "Overlay Pane" }) },
    });
    const overlayPane = withOverlay.nodes.p1;
    expect(isPaneNode(overlayPane) && overlayPane.stackId).toBe("ov");
    expect(validateFull(withOverlay).errors).toEqual([]);

    const setItem = applyStackCommand(withOverlay, {
      type: "setStackItem",
      stackId: "ov",
      itemId: "ov-item",
      patch: {
        visible: false,
        pointerEvents: "none",
        follow: false,
        opacity: 0.5,
        world: { x: 8, y: 9 },
        window: { width: 220, height: 140 },
      },
    });
    const updatedStack = setItem.nodes.ov;
    expect(updatedStack?.kind).toBe("stack");
    if (updatedStack && isStackNode(updatedStack)) {
      expect(updatedStack.items[0]).toEqual({
        id: "ov-item",
        nodeId: "ov-pane",
        name: "Overlay",
        visible: false,
        pointerEvents: "none",
        follow: false,
        opacity: 0.5,
        world: { x: 8, y: 9 },
        window: { width: 220, height: 140 },
      });
    }
    expect(validateFull(setItem).errors).toEqual([]);

    const removeItem = applyStackCommand(setItem, {
      type: "removeStackItem",
      stackId: "ov",
      itemId: "ov-item",
    });
    expect(removeItem.nodes["ov-pane"]).toBeUndefined();

    // Self-referential incoming stack is rejected as a cycle.
    const cyclicStack = {
      kind: "stack" as const,
      id: "cyc",
      items: [{ id: "ci", nodeId: "cyc" }],
    };
    const cyclicCommand: StackCommand = {
      type: "insertStackItem",
      stackId: "ov",
      item: { id: "i-cyc", nodeId: "cyc" },
      nodes: { cyc: cyclicStack },
    };
    expect(validateStackCommand(removeItem, cyclicCommand)).toContain("cycle");
    expect(applyStackCommand(removeItem, cyclicCommand)).toBe(removeItem);

    // Duplicate layer ids in groupLayers are rejected.
    expect(
      validateStackCommand(doc, {
        type: "groupLayers",
        layerIds: ["L1", "L1"],
        groupLayerId: "Dup",
        stackId: "DupStack",
      }),
    ).toContain("duplicate layer");
  });

  test("validateStackLayoutDoc rejects cycles and duplicate placement", () => {
    const cyclic: unknown = {
      version: "0.1.0",
      layers: [{ id: "L", rootId: "s", activePaneId: null }],
      nodes: {
        s: {
          kind: "stack",
          id: "s",
          items: [{ id: "i", nodeId: "s" }],
        },
      },
      activeLayerId: "L",
    };
    const result = validateStackLayoutDoc(cyclic);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes("cycle"))).toBe(true);

    const duplicate: unknown = {
      version: "0.1.0",
      layers: [
        { id: "L1", rootId: "p1", activePaneId: "p1" },
        { id: "L2", rootId: "p1", activePaneId: "p1" },
      ],
      nodes: { p1: { kind: "pane", id: "p1" } },
      activeLayerId: "L1",
    };
    const dupResult = validateStackLayoutDoc(duplicate);
    expect(dupResult.ok).toBe(false);
    expect(dupResult.errors.some((error) => error.includes("placed twice"))).toBe(true);
  });

  test("applyStackCommands batches and no-ops keep the same reference", () => {
    const doc = baseDoc();
    const same = applyStackCommands(doc, [
      { type: "setLayerName", layerId: "L1", name: "Base" },
      { type: "setLayerName", layerId: "missing", name: "Nope" } as unknown as StackCommand,
    ]);
    expect(same).toBe(doc);

    const next = applyStackCommands(doc, [
      { type: "setLayerName", layerId: "L1", name: "Renamed" },
      { type: "setLayerWorld", layerId: "L1", world: { x: 100, y: 200 } },
      { type: "setLayerOpacity", layerId: "L2", opacity: 0.4 },
    ]);
    expect(next).not.toBe(doc);
    expect(next.layers[0]!.name).toBe("Renamed");
    expect(next.layers[0]!.world).toEqual({ x: 100, y: 200 });
    expect(next.layers[1]!.opacity).toBe(0.4);
    expect(validateFull(next).errors).toEqual([]);

    // Invalid command keeps the exact reference and does not partially apply.
    expect(
      applyStackCommand(next, { type: "removeLayer", layerId: "L1" }) !== next,
    ).toBe(true);
    expect(
      applyStackCommand(doc, { type: "setLayerName", layerId: "missing", name: "X" }),
    ).toBe(doc);
  });

  test("createStackHistory undo/redo/batch/syncHidden and UI preservation", () => {
    const initial = createStackLayout({
      activeLayerId: "L1",
      layers: [
        { id: "L1", name: "One", root: { kind: "pane", id: "p1" } },
        { id: "L2", name: "Two", root: { kind: "pane", id: "p2" } },
      ],
    });
    const history = createStackHistory(initial, { limit: 10 });
    expect(history.canUndo).toBe(false);
    expect(history.apply({ type: "setLayerName", layerId: "L1", name: "Uno" })).toBe(true);
    expect(history.doc.layers[0]!.name).toBe("Uno");
    expect(history.canUndo).toBe(true);

    const batch: StackCommand[] = [
      { type: "setLayerWorld", layerId: "L1", world: { x: 12, y: 34 } },
      { type: "setLayerOpacity", layerId: "L2", opacity: 0.5 },
    ];
    expect(history.applyBatch(batch)).toBe(true);
    expect(history.entries).toHaveLength(2);
    expect(history.doc.layers[0]!.world).toEqual({ x: 12, y: 34 });
    expect(history.doc.layers[1]!.opacity).toBe(0.5);

    expect(history.undo()).toBe(true);
    expect(history.doc.layers[0]!.world).toBeUndefined();
    expect(history.doc.layers[1]!.opacity).toBeUndefined();
    expect(history.doc.layers[0]!.name).toBe("Uno");
    expect(history.canRedo).toBe(true);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[0]!.world).toEqual({ x: 12, y: 34 });

    // UI changes are history-neutral and preserved across undo.
    expect(history.apply({ type: "setUiPreferences", patch: { theme: "night" } })).toBe(true);
    expect(history.doc.ui?.theme).toBe("night");
    const entriesBeforeUndo = history.entries.length;
    expect(history.undo()).toBe(true);
    expect(history.entries.length).toBe(entriesBeforeUndo - 1);
    expect(history.doc.ui?.theme).toBe("night");

    // Hidden `_`-prefixed commands skip history by default, then sync once enabled.
    const hiddenLayerCommand: StackCommand = {
      type: "insertLayer",
      layer: { id: "_secret", rootId: "_stack", activePaneId: null },
      nodes: { _stack: { kind: "stack", id: "_stack", items: [] } },
    };
    const beforeHidden = history.doc;
    expect(history.apply(hiddenLayerCommand)).toBe(true);
    expect(history.doc.layers.some((layer) => layer.id === "_secret")).toBe(true);
    expect(history.doc.layers).not.toBe(beforeHidden.layers);
    const entryCount = history.entries.length;
    history.setSyncHidden(true);
    expect(history.apply({ type: "setLayerName", layerId: "_secret", name: "Secret" })).toBe(true);
    expect(history.entries.length).toBe(entryCount + 1);
    expect(history.undo()).toBe(true);
    // Hidden layer itself stays preserved across undo while its rename reverts.
    expect(history.doc.layers.some((layer) => layer.id === "_secret")).toBe(true);
    expect(history.doc.layers.find((layer) => layer.id === "_secret")?.name).toBeUndefined();

    // discardLast restores without pushing redo.
    const beforeDiscard = history.doc;
    expect(history.discardLast()).toBe(true);
    expect(history.doc).not.toBe(beforeDiscard);

    // Invalid/no-op history apply returns false and leaves state untouched.
    expect(history.apply({ type: "setLayerName", layerId: "missing", name: "x" })).toBe(false);
    history.reset(initial);
    expect(history.canUndo).toBe(false);
    expect(history.doc).toBe(initial);
  });

  test("computeStageGeometry computes frames, bounds, items and panes", () => {
    const doc = createStackLayout({
      activeLayerId: "L1",
      layers: [
        {
          id: "L1",
          name: "Base",
          world: { x: 10, y: 20 },
          root: {
            kind: "stack",
            id: "s1",
            label: "Root Stack",
            items: [
              {
                id: "i1",
                node: { kind: "pane", id: "p1", title: "P1" },
                world: { x: 5, y: 6 },
                opacity: 0.8,
              },
              {
                id: "i2",
                node: { kind: "pane", id: "p2", title: "P2" },
                visible: false,
                pointerEvents: "none",
                follow: false,
              },
              {
                id: "i3",
                node: {
                  kind: "stack",
                  id: "s1b",
                  items: [{ id: "i4", node: { kind: "pane", id: "p3" } }],
                },
              },
            ],
          },
        },
        {
          id: "L2",
          name: "Window",
          world: { x: 100, y: 120 },
          window: { width: 300, height: 200 },
          root: { kind: "pane", id: "pw" },
        },
        {
          id: "L3",
          name: "Max",
          world: { x: 500, y: 500 },
          window: { width: 200, height: 100, state: "maximized" },
          root: { kind: "pane", id: "pm" },
        },
        {
          id: "L4",
          name: "Pinned",
          follow: false,
          world: { x: 900, y: 900 },
          root: { kind: "pane", id: "pf" },
        },
      ],
    });
    const geo = computeStageGeometry(doc, { width: 800, height: 600 });
    expect(geo.layers.map((layer) => layer.layerId)).toEqual(["L1", "L2", "L3", "L4"]);
    expect(geo.layers[0]!.frame).toEqual({ x: 10, y: 20, width: 800, height: 600 });
    expect(geo.layers[0]!.box).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    expect(geo.layers[1]!.frame).toEqual({ x: 100, y: 120, width: 300, height: 200 });
    expect(geo.layers[2]!.frame).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    expect(geo.layers[2]!.maximized).toBe(true);
    expect(geo.layers[3]!.follow).toBe(false);
    // canvasBounds excludes follow:false layer (L4) and includes L1/L2/L3.
    expect(geo.canvasBounds).toEqual({ left: 0, top: 0, right: 810, bottom: 620 });
    const item1 = geo.items.find((item) => item.id === "i1")!;
    expect(item1.box).toEqual({ x: 5, y: 6, width: 800, height: 600 });
    expect(item1.frame).toEqual({ x: 15, y: 26, width: 800, height: 600 });
    expect(item1.opacity).toBe(0.8);
    const item2 = geo.items.find((item) => item.id === "i2")!;
    expect(item2.visible).toBe(false);
    expect(item2.interactive).toBe(false);
    expect(item2.follow).toBe(false);
    expect(geo.panesById.p1?.box.x).toBe(5);
    expect(geo.panesById.p1?.frame.x).toBe(15);
    expect(geo.stacksById.s1b?.depth).toBeGreaterThan(0);
    expect(geo.liveLayers).toHaveLength(4);

    const minDoc = applyStackCommand(doc, {
      type: "setLayerWindowState",
      layerId: "L2",
      state: "minimized",
    });
    const minGeo = computeStageGeometry(minDoc, { width: 800, height: 600 });
    expect(minGeo.layerById.L2?.live).toBe(false);
    expect(minGeo.layerById.L2?.minimized).toBe(true);
    expect(minGeo.liveLayers.some((layer) => layer.layerId === "L2")).toBe(false);
  });

  test("createStackLayerManagerDataSource rows/tree/search/pagination and planners", () => {
    const doc = baseDoc();
    const ds = createStackLayerManagerDataSource(() => doc);
    expect(ds.scope).toEqual({ kind: "global" });
    expect(ds.getSummary()).toEqual({ count: 2 });
    expect(ds.capabilities.canManageLayers).toBe(true);
    expect(ds.capabilities.newLayer).toBe(true);

    const collapsed = ds.getRows({ expandedKeys: new Set(), showHidden: false });
    expect(collapsed.rows.filter((row) => row.kind === "layer").map((row) => row.id)).toEqual([
      "L2",
      "L1",
    ]);
    const expanded = ds.getRows({
      expandedKeys: new Set(["layer:L2", "node:s2", "stack-item:s2:i-a"]),
      showHidden: false,
    });
    expect(expanded.rows.some((row) => row.kind === "stack" && row.id === "s2")).toBe(true);
    expect(expanded.rows.some((row) => row.kind === "stack-item" && row.id === "i-a")).toBe(true);
    expect(expanded.rows.some((row) => row.kind === "pane" && row.id === "p2")).toBe(true);

    const searched = ds.getRows({ query: "Alpha", showHidden: false });
    expect(searched.rows.some((row) => row.label.includes("Alpha"))).toBe(true);
    expect(searched.rows.some((row) => row.label.includes("Base"))).toBe(false);

    const paged = ds.getRows({ expandedKeys: new Set(["layer:L2", "node:s2"]), pageLimit: 2, showHidden: false });
    expect(paged.rows).toHaveLength(2);
    expect(paged.hasMore).toBe(true);

    // Planners produce valid stack commands.
    const plans = [
      ds.planAction({ type: "newLayer", name: "New" }),
      ds.planAction({ type: "duplicateLayer", layerId: "L2" }),
      ds.planAction({ type: "deleteLayer", layerId: "L1" }),
      ds.planAction({ type: "renameLayer", layerId: "L2", name: "Renamed" }),
      ds.planAction({ type: "setLayerVisible", layerId: "L1", visible: false }),
      ds.planAction({ type: "setLayerPointerEvents", layerId: "L1", pointerEvents: "none" }),
      ds.planAction({ type: "setLayerFollow", layerId: "L2", follow: false }),
      ds.planAction({ type: "attachOverlayStack", paneId: "p2", label: "Overlay" }),
      ds.planAction({ type: "addStackItem", stackId: "s2b", title: "Added" }),
      ds.planAction({ type: "setStackItem", stackId: "s2", itemId: "i-a", visible: false }),
      ds.planAction({ type: "focusNode", nodeId: "p1" }),
    ];
    for (const plan of plans) {
      expect(plan).not.toBeNull();
      expect(plan!.commands.length).toBeGreaterThan(0);
      const nextDoc = applyStackCommands(doc, plan!.commands);
      expect(nextDoc).not.toBe(doc);
      expect(validateFull(nextDoc).errors).toEqual([]);
      for (const command of plan!.commands) {
        expect(validateStackCommand(doc, command)).toBeNull();
      }
    }
    expect(ds.planAction({ type: "renameLayer", layerId: "L2", name: "Group" })).toBeNull();

    const newPlan = planNewStackLayer(doc, { name: "Fresh" });
    expect(validateStackCommand(doc, newPlan.command)).toBeNull();
    expect(newPlan.activePaneId).toBeNull();
    expect(newPlan.command.type).toBe("insertLayer");
    const appliedNew = applyStackCommand(doc, newPlan.command);
    expect(appliedNew.layers.at(-1)?.id).toBe(newPlan.layerId);
    expect(validateFull(appliedNew).errors).toEqual([]);

    const dup = planDuplicateStackLayer(doc, "L2");
    expect(dup).not.toBeNull();
    expect(dup!.layerId).toBe("L2-copy");
    expect(validateStackCommand(doc, dup!.command)).toBeNull();
    const appliedDup = applyStackCommand(doc, dup!.command);
    expect(validateFull(appliedDup).errors).toEqual([]);
    expect(dup!.command.nodes[dup!.rootId]?.kind).toBe("stack");

    const del = planDeleteStackLayer(doc, "L1");
    expect(del).not.toBeNull();
    expect(validateStackCommand(doc, del!)).toBeNull();
    expect(planDeleteStackLayer(applyStackCommand(doc, del!), "L2")).toBeNull();

    // Minimized window activation restores normal then focuses as a batch.
    const winDoc = createStackLayout({
      activeLayerId: "Base",
      layers: [
        {
          id: "Base",
          root: { kind: "stack", id: "sb", items: [{ id: "sb-i", node: { kind: "pane", id: "pb" } }] },
        },
        {
          id: "Win",
          window: { width: 300, height: 200, state: "minimized" },
          root: { kind: "stack", id: "sw", items: [{ id: "sw-i", node: { kind: "pane", id: "pw" } }] },
        },
      ],
    });
    const winDs = createStackLayerManagerDataSource(() => winDoc);
    const activate = winDs.planAction({ type: "activateLayer", layerId: "Win" });
    expect(activate?.commands.map((command) => command.type)).toEqual([
      "setLayerWindowState",
      "focusLayer",
    ]);
    const activated = applyStackCommands(winDoc, activate!.commands);
    expect(activated.activeLayerId).toBe("Win");
    expect(activated.layers[1]!.window?.state).toBeUndefined();
    expect(validateFull(activated).errors).toEqual([]);

    // Hidden layers are omitted unless showHidden is true.
    const hiddenDoc = applyStackCommand(
      doc,
      {
        type: "insertLayer",
        layer: { id: "_hidden", rootId: "_hs", activePaneId: null },
        nodes: { _hs: { kind: "stack", id: "_hs", items: [] } },
        index: 0,
      },
    );
    const hiddenDs = createStackLayerManagerDataSource(() => hiddenDoc);
    expect(hiddenDs.getRows({ showHidden: false }).rows.some((row) => row.id === "_hidden")).toBe(false);
    expect(hiddenDs.getRows({ showHidden: true }).rows.some((row) => row.id === "_hidden")).toBe(true);
  });

  test("planStackLayerAction validates action payloads and no-ops", () => {
    const doc = baseDoc();
    expect(planStackLayerAction(doc, { type: "unknown" })).toBeNull();
    expect(planStackLayerAction(doc, { type: "deleteLayer" })).toBeNull();
    expect(planStackLayerAction(doc, { type: "setLayerVisible", layerId: "L1" })).toBeNull();
    expect(planStackLayerAction(doc, { type: "setStackItem", stackId: "s2", itemId: "missing", visible: false })).toBeNull();
    expect(planStackLayerAction(doc, { type: "focusNode", nodeId: "missing" })).toBeNull();
    expect(planStackLayerAction(doc, { type: "removeNode", nodeId: "p1" })).toBeNull();
    const attach = planStackLayerAction(doc, { type: "attachOverlayStack", paneId: "p2" });
    expect(attach).not.toBeNull();
    const withOverlay = applyStackCommands(doc, attach!.commands);
    const overlayPane = withOverlay.nodes.p2;
    const stackId = overlayPane && isPaneNode(overlayPane) ? overlayPane.stackId : undefined;
    expect(stackId).toBeTruthy();
    const removeStack = planStackLayerAction(withOverlay, {
      type: "removeStack",
      stackId: stackId!,
    });
    expect(removeStack).not.toBeNull();
    expect(removeStack!.commands).toHaveLength(1);
    expect(removeStack!.commands[0]!.type).toBe("removeStack");
  });

  test("Bun.build tree-shakes the stack slice free of Pipe code and reduces size", async () => {
    const stackResult = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../src/stack/index.ts")],
      format: "esm",
      target: "browser",
      minify: true,
    });
    expect(stackResult.success).toBe(true);
    const stackText = await stackResult.outputs[0]!.text();
    for (const keyword of [
      "nl-pipe-strip",
      "nl-pipe-settings",
      "resolvePipeTraits",
      "fillMinLength",
      "equalizePipe",
      "createPipe",
      "mountLayout",
    ]) {
      expect(stackText.includes(keyword)).toBe(false);
    }
    expect(stackText.length).toBeGreaterThan(0);

    const fullResult = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../src/index.ts")],
      format: "esm",
      target: "browser",
      minify: true,
    });
    expect(fullResult.success).toBe(true);
    const fullText = await fullResult.outputs[0]!.text();
    expect(fullText).toContain("resolvePipeTraits");
    expect(stackText.length).toBeLessThan(fullText.length * 0.6);
    expect(stackText.length / fullText.length).toBeLessThan(0.5);
  });
});
