import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createLayerManagerDataSource,
  createLayout,
  planActivateLayer,
  planAddScopedStack,
  planDeleteLayer,
  planLayerOpacity,
  planLayerRename,
  planMoveLayer,
  planRemoveStack,
  planRemoveStackItem,
  planSetStackItem,
  validate,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type LayerManagerAction,
} from "../src/index.ts";

function sampleDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "L2",
    layers: [
      {
        id: "L1",
        name: "One",
        root: {
          kind: "pipe",
          id: "root1",
          flowAxis: "x",
          label: "OnePipe",
          children: [
            {
              kind: "stack",
              id: "st1",
              label: "Stack 1",
              items: [{ id: "si1", node: { id: "sp1", title: "Stack Pane" } }],
            },
            { id: "p1", title: "Pane One" },
          ],
        },
      },
      {
        id: "L2",
        name: "Two",
        root: {
          kind: "pipe",
          id: "root2",
          flowAxis: "x",
          label: "TwoPipe",
          children: [
            {
              kind: "stack",
              id: "st2",
              label: "Stack 2",
              items: [{ id: "si2", node: { id: "sp2", title: "External Stack Pane" } }],
            },
            { id: "p2", title: "Pane Two" },
          ],
        },
      },
    ],
  });
}

describe("layer manager data source", () => {
  test("global scope lists layers lazily, paginates, searches and summarizes", () => {
    const doc = sampleDoc();
    const source = createLayerManagerDataSource(() => doc, { kind: "global" });
    expect(source.scope).toEqual({ kind: "global" });
    expect(source.capabilities.layerActions).toBe(true);
    expect(source.capabilities.canNewLayer).toBe(true);
    expect(source.capabilities.canRenameLayer).toBe(true);
    expect(source.capabilities.allowedActions.has("new-layer")).toBe(true);

    const page = source.getRows({
      expandedKeys: new Set(["layer:L1", "node:root1"]),
      pageLimit: 60,
      showHidden: false,
    });
    expect(page.totalShown).toBe(page.rows.length);
    const ids = page.rows.map((row) => `${row.kind}:${row.id}`);
    expect(ids).toContain("layer:L2");
    expect(ids).toContain("layer:L1");
    expect(ids).toContain("pipe:root1");
    expect(ids).toContain("pane:p1");
    expect(ids).not.toContain("pane:p2");
    expect(page.rows.length).toBeGreaterThan(3);

    const small = source.getRows({
      expandedKeys: new Set(["layer:L1"]),
      pageLimit: 1,
      showHidden: false,
    });
    expect(small.rows).toHaveLength(1);
    expect(small.totalShown).toBe(1);
    expect(small.hasMore).toBe(true);

    const search = source.getRows({
      pageLimit: 20,
      query: "p2",
      showHidden: false,
    });
    expect(search.rows.some((row) => row.kind === "pane" && row.id === "p2")).toBe(true);

    const selected = source.getRows({
      selectedId: "L1",
      expandedKeys: new Set(["layer:L1"]),
      pageLimit: 10,
      showHidden: false,
    });
    expect(selected.rows.find((row) => row.kind === "layer" && row.id === "L1")?.selected).toBe(true);

    expect(source.getSummary()).toEqual({ count: 2 });
  });

  test("pipe scope isolates rows and rejects external/global actions", () => {
    const doc = sampleDoc();
    const source = createLayerManagerDataSource(() => doc, { kind: "pipe", pipeId: "root1" });
    expect(source.capabilities.layerActions).toBe(false);
    expect(source.capabilities.globalLayerActions).toBe(false);
    expect(source.capabilities.canManageLayers).toBe(false);
    expect(source.capabilities.canNewLayer).toBe(false);
    expect(source.capabilities.canDuplicateLayer).toBe(false);
    expect(source.capabilities.canDeleteLayer).toBe(false);
    expect(source.capabilities.canGroupLayers).toBe(false);
    expect(source.capabilities.canUngroupLayers).toBe(false);
    expect(source.capabilities.canReorderLayer).toBe(false);
    expect(source.capabilities.canRenameLayer).toBe(false);
    for (const forbidden of [
      "new-layer",
      "duplicate-layer",
      "delete-layer",
      "group-layers",
      "ungroup-layers",
      "reorder-layer",
      "move-layer",
      "rename-layer",
    ]) {
      expect(source.capabilities.allowedActions.has(forbidden)).toBe(false);
    }

    const page = source.getRows({
      expandedKeys: new Set(["node:root1"]),
      pageLimit: 60,
      showHidden: false,
    });
    expect(page.rows.some((row) => row.kind === "layer")).toBe(false);
    const ids = page.rows.map((row) => row.id);
    expect(ids).toContain("root1");
    expect(ids).toContain("st1");
    expect(ids).toContain("p1");
    expect(ids).not.toContain("root2");
    expect(ids).not.toContain("p2");
    expect(ids).not.toContain("L1");
    expect(ids).not.toContain("L2");
    expect(ids).not.toContain("st2");

    for (const type of [
      "new-layer",
      "duplicate-layer",
      "delete-layer",
      "group-layers",
      "ungroup-layers",
      "reorder-layer",
      "rename-layer",
      "activate-layer",
      "set-layer-opacity",
    ]) {
      expect(source.planAction({ type, layerId: "L1" } as LayerManagerAction)).toBeNull();
    }

    // Internal stack/node actions work; external targets are rejected.
    expect(source.planAction({ type: "add-stack", pipeId: "root1" })).not.toBeNull();
    expect(source.planAction({ type: "add-stack" })).not.toBeNull();
    expect(source.planAction({ type: "add-stack", pipeId: "root2" })).toBeNull();
    expect(source.planAction({ type: "add-stack-item", stackId: "st1" })).not.toBeNull();
    expect(source.planAction({ type: "add-stack-item", stackId: "st2" })).toBeNull();
    expect(source.planAction({ type: "remove-stack", stackId: "st2" })).toBeNull();
    expect(
      source.planAction({ type: "set-stack-item", stackId: "st2", itemId: "si2", visible: false }),
    ).toBeNull();
    expect(
      source.planAction({ type: "focus-node", nodeId: "p1" })?.command?.type,
    ).toBe("focus-pane");
    expect(source.planAction({ type: "focus-node", nodeId: "p2" })).toBeNull();
    expect(source.planAction({ type: "remove-node", nodeId: "p2" })).toBeNull();
    expect(source.planAction({ type: "remove-node", nodeId: "p1" })?.command?.type).toBe(
      "remove-pane",
    );
    expect(source.planAction({ type: "attach-overlay-stack", paneId: "p1" })).not.toBeNull();
    expect(source.planAction({ type: "attach-overlay-stack", paneId: "p2" })).toBeNull();

    expect(source.getSummary()).toEqual({ count: expect.any(Number), titlePipeLabel: "OnePipe" });
  });

  test("global scope plans layer actions, including grouped/ungrouped and minimized windows", () => {
    const doc = sampleDoc();
    let current = doc;
    const source = createLayerManagerDataSource(() => current, { kind: "global" });

    const newLayer = source.planAction({ type: "new-layer", viewportWidth: 1000, viewportHeight: 800 });
    expect(newLayer?.command?.type).toBe("insert-layer");
    expect(newLayer?.layerId).toBeDefined();
    expect(validateCommand(current, newLayer!.command!)).toBeNull();

    const duplicate = source.planAction({ type: "duplicate-layer", layerId: "L1" });
    expect(duplicate?.command?.type).toBe("insert-layer");
    expect(duplicate?.layerId).toBe("L1-copy");
    expect(validateCommand(current, duplicate!.command!)).toBeNull();

    expect(source.planAction({ type: "delete-layer", layerId: "L1" })?.command?.type).toBe(
      "remove-layer",
    );
    expect(source.planAction({ type: "rename-layer", layerId: "L1", name: "Renamed" })?.command).toEqual({
      type: "set-layer-name",
      layerId: "L1",
      name: "Renamed",
    });
    expect(source.planAction({ type: "set-layer-opacity", layerId: "L1", percent: 40 })?.command).toEqual({
      type: "set-layer-opacity",
      layerId: "L1",
      opacity: 0.4,
    });
    expect(source.planAction({ type: "reorder-layer", layerId: "L1", visualIndex: 0 })?.command?.type).toBe(
      "move-layer",
    );
    expect(source.planAction({ type: "activate-layer", layerId: "L1" })?.command).toEqual({
      type: "focus-layer",
      layerId: "L1",
    });

    const grouped = source.planAction({ type: "group-layers", layerIds: ["L1", "L2"], name: "Folder" });
    expect(grouped?.command?.type).toBe("group-layers");
    expect(validateCommand(current, grouped!.command!)).toBeNull();
    current = applyCommand(current, grouped!.command!);
    expect(validate(current).ok).toBe(true);
    const groupId = (grouped!.command as Extract<LayoutCommand, { type: "group-layers" }>).groupLayerId;
    expect(source.planAction({ type: "ungroup-layers", layerId: groupId })?.command?.type).toBe(
      "ungroup-layers",
    );

    // Minimized window activation restores normal then focuses.
    const windowDoc: LayoutDoc = {
      ...sampleDoc(),
      layers: [
        { id: "main", rootId: "root1", activePaneId: "p1" },
        {
          id: "win",
          rootId: "root2",
          activePaneId: "p2",
          window: { width: 320, height: 240, state: "minimized" },
        },
      ],
    };
    const winSource = createLayerManagerDataSource(() => windowDoc, { kind: "global" });
    const activate = winSource.planAction({ type: "activate-layer", layerId: "win" });
    expect(activate?.commands.map((command) => command.type)).toEqual([
      "set-layer-window-state",
      "focus-layer",
    ]);
  });

  test("global scope plans stack actions and validates closeable/ungroupable invariants", () => {
    const doc = sampleDoc();
    let current = doc;
    const source = createLayerManagerDataSource(() => current, { kind: "global" });

    const addStack = source.planAction({ type: "add-stack", pipeId: "root1" });
    expect(addStack?.command?.type).toBe("insert-stack");
    expect(validateCommand(current, addStack!.command!)).toBeNull();
    current = applyCommand(current, addStack!.command!);
    const stackId = addStack!.stackId!;

    const addItem = source.planAction({ type: "add-stack-item", stackId });
    expect(addItem?.command?.type).toBe("insert-stack-item");
    expect(validateCommand(current, addItem!.command!)).toBeNull();
    current = applyCommand(current, addItem!.command!);
    const itemId = addItem!.itemId!;

    const addItem2 = source.planAction({ type: "add-stack-item", stackId });
    current = applyCommand(current, addItem2!.command!);
    const itemId2 = addItem2!.itemId!;
    const paneId2 = addItem2!.paneId!;

    const moved = source.planAction({ type: "move-stack-item", stackId, itemId: itemId2, direction: -1 });
    expect(moved?.command?.type).toBe("move-stack-item");
    current = applyCommand(current, moved!.command!);

    const patched = source.planAction({
      type: "set-stack-item",
      stackId,
      itemId,
      patch: { visible: false, opacity: 0.5 },
    });
    expect(patched?.command?.type).toBe("set-stack-item");
    expect(validateCommand(current, patched!.command!)).toBeNull();
    current = applyCommand(current, patched!.command!);

    const removeItem = source.planAction({ type: "remove-stack-item", stackId, itemId });
    expect(removeItem?.command?.type).toBe("remove-stack-item");
    expect(validateCommand(current, removeItem!.command!)).toBeNull();
    current = applyCommand(current, removeItem!.command!);

    const attach = source.planAction({ type: "attach-overlay-stack", paneId: "p1" });
    expect(attach?.command?.type).toBe("insert-stack");
    expect(validateCommand(current, attach!.command!)).toBeNull();
    current = applyCommand(current, attach!.command!);
    const removeStack = source.planAction({ type: "remove-stack", stackId: attach!.stackId! });
    expect(removeStack?.command?.type).toBe("remove-stack");

    // A stack containing a non-closeable pane cannot be removed or have the item removed.
    const protectedPane = applyCommand(current, {
      type: "set-pane-closeable",
      paneId: paneId2,
      closeable: false,
    });
    current = protectedPane;
    expect(source.planAction({ type: "remove-stack", stackId })).toBeNull();
    expect(source.planAction({ type: "remove-stack-item", stackId, itemId: itemId2 })).toBeNull();
  });

  test("direct planner exports validate and return expected commands", () => {
    const doc = sampleDoc();
    expect(planLayerRename("L1", "  Hello ")).toEqual({
      type: "set-layer-name",
      layerId: "L1",
      name: "Hello",
    });
    expect(planLayerOpacity("L1", 50)).toEqual({
      type: "set-layer-opacity",
      layerId: "L1",
      opacity: 0.5,
    });
    expect(planLayerRename(doc, "missing", "x")).toBeNull();
    expect(planLayerOpacity(doc, "missing", 50)).toBeNull();
    expect(planDeleteLayer(doc, "L1")?.type).toBe("remove-layer");
    expect(planMoveLayer(doc, "L1", 0)?.type).toBe("move-layer");
    expect(planActivateLayer(doc, "L1")?.type).toBe("focus-layer");
    expect(planAddScopedStack(doc, "root1", "Custom")?.command).toMatchObject({
      type: "insert-stack",
      parentId: "root1",
      stack: { label: "Custom" },
    });
    expect(planRemoveStack(doc, "st1")?.type).toBe("remove-stack");
    expect(planRemoveStackItem(doc, "st1", "si1")?.type).toBe("remove-stack-item");
    expect(
      planSetStackItem(doc, "st1", "si1", { visible: false })?.type,
    ).toBe("set-stack-item");
    expect(planSetStackItem(doc, "st1", "si1", { visible: true })).toBeNull();
  });
});
