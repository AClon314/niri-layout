import { describe, expect, test } from "bun:test";
import {
  LAYOUT_VERSION,
  applyCommand,
  applyCommands,
  assertValid,
  clone,
  computeGeometry,
  createHistory,
  createLayout,
  createLayoutView,
  createPane,
  createPipe,
  createStack,
  describeCommand,
  deserialize,
  findNodePosition,
  firstPaneInSubtree,
  focusTargetInSubtree,
  getStack,
  isAncestor,
  isLayerGroup,
  isStack,
  isStackItemInteractive,
  isStackItemVisible,
  layerNodeIds,
  layerOfNode,
  layerPaneIds,
  parentOf,
  parseBranchPayload,
  pathOf,
  planBranchImport,
  remapBranchIds,
  repair,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  resolveStackItemWindow,
  resolveStackItemWorld,
  serialize,
  serializeBranch,
  validate,
  validateBranchPayload,
  validateCommand,
  type LayoutDoc,
  type StackItem,
  type StackNode,
} from "../src/index.ts";

function threeLayerDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "L2",
    layers: [
      {
        id: "L1",
        name: "Base",
        world: { x: 10, y: 20 },
        opacity: 0.8,
        root: {
          kind: "pipe",
          id: "r1",
          flowAxis: "x",
          label: "base-root",
          children: [{ kind: "pane", id: "p1", title: "P1" }],
        },
      },
      {
        id: "L2",
        name: "Middle",
        world: { x: 40, y: 60 },
        root: {
          kind: "pipe",
          id: "r2",
          flowAxis: "x",
          label: "mid-root",
          children: [
            { kind: "pane", id: "p2a", title: "P2A" },
            { kind: "pane", id: "p2b", title: "P2B" },
          ],
        },
        activePaneId: "p2b",
      },
      {
        id: "L3",
        name: "HUD",
        follow: false,
        window: { width: 420, height: 280 },
        world: { x: 100, y: 120 },
        root: {
          kind: "pipe",
          id: "r3",
          flowAxis: "x",
          label: "hud-root",
          children: [{ kind: "pane", id: "p3", title: "P3" }],
        },
      },
    ],
  });
}

describe("StackNode data model, helpers, validation, repair & serialization", () => {
  test("createStack and StackItem helpers resolve defaults and canonicalize", () => {
    const itemDefault: StackItem = {
      id: "i1",
      nodeId: "n1",
      name: "  Layer A  ",
      visible: true,
      opacity: 1,
      pointerEvents: "auto",
      follow: true,
      world: { x: 0, y: 0 },
    };
    const itemExplicit: StackItem = {
      id: "i2",
      nodeId: "n2",
      name: "Locked HUD",
      visible: false,
      opacity: 0.4,
      pointerEvents: "none",
      follow: false,
      world: { x: 24, y: -12 },
      window: { width: 320, height: 200 },
    };

    const stack = createStack("s1", [itemDefault, itemExplicit], {
      label: "Effects",
      size: 400,
      crossSize: "100%",
      minSize: 180,
      activeItemId: "i1",
    });

    expect(isStack(stack)).toBe(true);
    expect(isStack(createPane({ id: "p" }))).toBe(false);
    expect(stack.kind).toBe("stack");
    expect(stack.id).toBe("s1");
    expect(stack.label).toBe("Effects");
    expect(stack.size).toBe(400);
    expect(stack.crossSize).toBe("100%");
    expect(stack.minSize).toBe(180);
    expect(stack.activeItemId).toBe("i1");

    // Defaults omitted on canonicalized itemDefault
    const sItem1 = stack.items[0]!;
    expect(sItem1).toEqual({ id: "i1", nodeId: "n1", name: "Layer A" });
    expect("visible" in sItem1).toBe(false);
    expect("opacity" in sItem1).toBe(false);
    expect("pointerEvents" in sItem1).toBe(false);
    expect("follow" in sItem1).toBe(false);
    expect("world" in sItem1).toBe(false);

    expect(isStackItemVisible(sItem1)).toBe(true);
    expect(isStackItemInteractive(sItem1)).toBe(true);
    expect(resolveStackItemFollow(sItem1)).toBe(true);
    expect(resolveStackItemOpacity(sItem1)).toBe(1);
    expect(resolveStackItemPointerEvents(sItem1)).toBe("auto");
    expect(resolveStackItemWorld(sItem1)).toEqual({ x: 0, y: 0 });
    expect(resolveStackItemWindow(sItem1)).toBeNull();

    // Non-default item preserved and returns fresh copies
    const sItem2 = stack.items[1]!;
    expect(isStackItemVisible(sItem2)).toBe(false);
    expect(isStackItemInteractive(sItem2)).toBe(false);
    expect(resolveStackItemFollow(sItem2)).toBe(false);
    expect(resolveStackItemOpacity(sItem2)).toBe(0.4);
    expect(resolveStackItemPointerEvents(sItem2)).toBe("none");
    const w = resolveStackItemWorld(sItem2);
    expect(w).toEqual({ x: 24, y: -12 });
    expect(w).not.toBe(sItem2.world);
    const win = resolveStackItemWindow(sItem2);
    expect(win).toEqual({ width: 320, height: 200 });
    expect(win).not.toBe(sItem2.window);

    // Minimized window item is visible but not interactive
    const minItem: StackItem = {
      id: "i3",
      nodeId: "n3",
      window: { width: 300, height: 200, state: "minimized" },
    };
    expect(isStackItemVisible(minItem)).toBe(true);
    expect(isStackItemInteractive(minItem)).toBe(false);
  });

  test("createLayout accepts a StackNode as Layer.rootId and serializes round-trip cleanly", () => {
    const doc = createLayout({
      layers: [
        {
          id: "G1",
          name: "Composite",
          root: {
            kind: "stack",
            id: "stack-root",
            label: "Composite",
            activeItemId: "item-a",
            items: [
              {
                id: "item-a",
                name: "Canvas",
                visible: true,
                opacity: 1,
                pointerEvents: "auto",
                follow: true,
                world: { x: 0, y: 0 },
                node: {
                  kind: "pipe",
                  id: "pipe-a",
                  flowAxis: "x",
                  label: "Canvas Pipe",
                  children: [{ kind: "pane", id: "pa", title: "Alpha" }],
                },
              },
              {
                id: "item-b",
                name: "Overlay",
                opacity: 0.75,
                world: { x: 16, y: 24 },
                window: { width: 360, height: 240 },
                node: {
                  kind: "pipe",
                  id: "pipe-b",
                  flowAxis: "y",
                  label: "Overlay Pipe",
                  children: [{ kind: "pane", id: "pb", title: "Beta" }],
                },
              },
            ],
          },
        },
      ],
    });

    expect(validate(doc)).toEqual({ ok: true, errors: [] });
    expect(isLayerGroup(doc, doc.layers[0]!)).toBe(true);
    expect(getStack(doc, "stack-root")?.items.length).toBe(2);
    expect(doc.layers[0]!.activePaneId).toBe("pa");

    const raw = serialize(doc);
    const parsed = JSON.parse(raw) as Record<string, any>;
    // Defaults omitted in serialized StackItem
    expect(parsed.nodes["stack-root"].items[0]).toEqual({
      id: "item-a",
      nodeId: "pipe-a",
      name: "Canvas",
    });

    const { doc: roundTripped, errors } = deserialize(raw);
    expect(errors).toEqual([]);
    expect(serialize(roundTripped)).toBe(raw);

    const cloned = clone(doc);
    expect(cloned).toEqual(doc);
    expect(cloned.nodes["stack-root"]).not.toBe(doc.nodes["stack-root"]);
    expect((cloned.nodes["stack-root"] as StackNode).items).not.toBe(
      (doc.nodes["stack-root"] as StackNode).items,
    );
  });

  test("validate rejects unknown fields, prototype pollution, cycles, dangling refs & duplicate placement", () => {
    const base = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "stack",
            id: "s",
            items: [
              {
                id: "i1",
                node: {
                  kind: "pipe",
                  id: "p1",
                  flowAxis: "x",
                  label: "One",
                  children: [{ kind: "pane", id: "a" }],
                },
              },
            ],
          },
        },
      ],
    });
    expect(validate(base).ok).toBe(true);

    // Unknown field on StackNode
    const unknownStackField = JSON.parse(serialize(base));
    unknownStackField.nodes.s.extra = 123;
    expect(validate(unknownStackField).ok).toBe(false);
    expect(validate(unknownStackField).errors).toContain("nodes.s.extra: unknown field");

    // Global field & window rejected on StackNode
    const globalOnStack = JSON.parse(serialize(base));
    globalOnStack.nodes.s.resizeMode = "split";
    globalOnStack.nodes.s.window = { width: 100, height: 100 };
    const globalRes = validate(globalOnStack);
    expect(globalRes.ok).toBe(false);
    expect(globalRes.errors).toContain("nodes.s.resizeMode: resizeMode is a global document property");
    expect(globalRes.errors).toContain("nodes.s.window: window is a layer property");

    // Prototype pollution key on StackNode & StackItem
    const protoStack = JSON.parse(
      serialize(base).replace('"items":[', '"__proto__":{"polluted":true},"items":['),
    );
    expect(validate(protoStack).ok).toBe(false);
    expect(validate(protoStack).errors.some((e) => e.includes("forbidden key"))).toBe(true);

    const protoItem = JSON.parse(
      serialize(base).replace('"id":"i1"', '"id":"i1","constructor":"bad"'),
    );
    expect(validate(protoItem).ok).toBe(false);
    expect(validate(protoItem).errors.some((e) => e.includes("forbidden key"))).toBe(true);

    // Unknown field on StackItem
    const unknownItemField = JSON.parse(serialize(base));
    unknownItemField.nodes.s.items[0].bogus = true;
    expect(validate(unknownItemField).errors).toContain("nodes.s.items[0].bogus: unknown field");

    // Dangling activeItemId
    const badActive = JSON.parse(serialize(base));
    badActive.nodes.s.activeItemId = "missing-item";
    expect(validate(badActive).errors).toContain("nodes.s.activeItemId: unknown item missing-item");

    // Duplicate item.id and duplicate item.nodeId
    const dupItems = JSON.parse(serialize(base));
    dupItems.nodes.s.items.push({ id: "i1", nodeId: "p1" });
    const dupErrs = validate(dupItems).errors;
    expect(dupErrs).toContain("nodes.s.items[1].id: duplicate item id i1");
    expect(dupErrs).toContain("nodes.s.items[1].nodeId: duplicate item nodeId p1");

    // Cycle: Stack -> Pipe -> Stack
    const cycleDoc = JSON.parse(serialize(base));
    cycleDoc.nodes.p1.children.push("s");
    expect(validate(cycleDoc).errors.some((e) => e.includes("cycle at s"))).toBe(true);

    // Pane.stackId pointing to a non-stack node or missing node
    const badPaneStack = JSON.parse(serialize(base));
    badPaneStack.nodes.a.stackId = "p1";
    expect(validate(badPaneStack).errors).toContain("nodes.a.stackId: node p1 must be a stack");

    const missingPaneStack = JSON.parse(serialize(base));
    missingPaneStack.nodes.a.stackId = "ghost";
    expect(validate(missingPaneStack).errors).toContain("nodes.a.stackId: unknown stack node ghost");

    // Pane.stackId cycle: Pane -> Stack -> Pane
    const paneStackCycle: LayoutDoc = {
      version: LAYOUT_VERSION,
      layers: [{ id: "L", rootId: "r", activePaneId: "a" }],
      nodes: {
        r: { kind: "pipe", id: "r", flowAxis: "x", label: "niri", children: ["a"] },
        a: { kind: "pane", id: "a", stackId: "st" },
        st: { kind: "stack", id: "st", items: [{ id: "it", nodeId: "a" }] },
      },
      activeLayerId: "L",
    };
    expect(validate(paneStackCycle).errors.some((e) => e.includes("cycle at a"))).toBe(true);

    // Duplicate placement of same StackNode on two panes
    const dupStack: LayoutDoc = {
      version: LAYOUT_VERSION,
      layers: [{ id: "L", rootId: "r", activePaneId: "a" }],
      nodes: {
        r: { kind: "pipe", id: "r", flowAxis: "x", label: "niri", children: ["a", "b"] },
        a: { kind: "pane", id: "a", stackId: "st" },
        b: { kind: "pane", id: "b", stackId: "st" },
        st: { kind: "stack", id: "st", items: [] },
      },
      activeLayerId: "L",
    };
    expect(validate(dupStack).errors.some((e) => e.includes("stack st is placed twice"))).toBe(true);
  });

  test("repair normalizes StackNode & StackItem, drops invalid/dangling items & cuts cycles", () => {
    const dirty = {
      version: LAYOUT_VERSION,
      activeLayerId: "L",
      layers: [{ id: "L", rootId: "s", activePaneId: "dead" }],
      nodes: {
        s: {
          kind: "stack",
          id: "s",
          extraField: "drop-me",
          activeItemId: "nonexistent",
          items: [
            {
              id: "ok",
              nodeId: "p1",
              visible: true,
              opacity: 1,
              pointerEvents: "auto",
              follow: true,
              world: { x: 0, y: 0 },
              extra: "drop",
            },
            { id: "dangling", nodeId: "missing" },
            { id: "cycle", nodeId: "s" },
            { id: "ok", nodeId: "p2" },
          ],
        },
        p1: {
          kind: "pipe",
          id: "p1",
          flowAxis: "x",
          children: ["a"],
        },
        p2: {
          kind: "pipe",
          id: "p2",
          flowAxis: "x",
          children: [],
        },
        a: {
          kind: "pane",
          id: "a",
          stackId: "not-a-stack",
        },
      },
    };

    const fixed = repair(dirty);
    expect(validate(fixed)).toEqual({ ok: true, errors: [] });
    const stack = getStack(fixed, "s")!;
    expect(stack.items).toEqual([{ id: "ok", nodeId: "p1" }]);
    expect(stack.activeItemId).toBeUndefined();
    expect("extraField" in stack).toBe(false);
    // Unlabelled pipe inside stack got a valid label
    expect(fixed.nodes.p1?.kind === "pipe" && fixed.nodes.p1.label).toBeTruthy();
    // Invalid pane.stackId was removed
    expect(fixed.nodes.a?.kind === "pane" && fixed.nodes.a.stackId).toBeUndefined();
    // Unreachable p2 was pruned
    expect(fixed.nodes.p2).toBeUndefined();
    // Active pane repaired to a
    expect(fixed.layers[0]!.activePaneId).toBe("a");
  });

  test("firstPane & focusTargetInSubtree prioritize activeItemId, then topmost interactive/visible", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "stack",
            id: "s",
            items: [
              {
                id: "bottom",
                node: {
                  kind: "pipe",
                  id: "pb",
                  flowAxis: "x",
                  label: "B",
                  children: [{ kind: "pane", id: "pane-bottom" }],
                },
              },
              {
                id: "mid",
                node: {
                  kind: "pipe",
                  id: "pm",
                  flowAxis: "x",
                  label: "M",
                  children: [{ kind: "pane", id: "pane-mid" }],
                },
              },
              {
                id: "top-hidden",
                visible: false,
                node: {
                  kind: "pipe",
                  id: "pt",
                  flowAxis: "x",
                  label: "T",
                  children: [{ kind: "pane", id: "pane-top-hidden" }],
                },
              },
            ],
          },
        },
      ],
    });
    // Without activeItemId, skips hidden top item and picks topmost interactive ("mid")
    expect(firstPaneInSubtree(doc, "s")).toBe("pane-mid");

    // With explicit activeItemId pointing to interactive "bottom", prefers "bottom"
    const withActive: LayoutDoc = {
      ...doc,
      nodes: {
        ...doc.nodes,
        s: { ...(doc.nodes.s as StackNode), activeItemId: "bottom" },
      },
    };
    expect(firstPaneInSubtree(withActive, "s")).toBe("pane-bottom");
    expect(
      focusTargetInSubtree(withActive, { ...withActive.layers[0]!, activePaneId: null }, "s"),
    ).toBe("pane-bottom");
  });
});

describe("group-layers and ungroup-layers commands", () => {
  test("groups multi-layers preserving z-order, inserts at topmost z-index, and round-trips undo/redo", () => {
    const initial = threeLayerDoc();
    const history = createHistory(initial);

    // Pass layerIds in reverse order ["L3", "L1"] — should keep bottom→top order [L1, L3]
    // Initial layers: [L1 (0), L2 (1), L3 (2)]. Topmost grouped is L3 (index 2).
    // Remaining non-grouped below index 2: [L2]. So resulting order: [L2, G].
    const groupCmd = {
      type: "group-layers" as const,
      layerIds: ["L3", "L1"],
      groupLayerId: "G",
      stackId: "stack-g",
      name: "Overlays",
    };
    expect(describeCommand(groupCmd)).toContain("group-layers");
    expect(history.apply(groupCmd)).toBe(true);

    const grouped = history.doc;
    expect(validate(grouped)).toEqual({ ok: true, errors: [] });
    expect(grouped.layers.map((l) => l.id)).toEqual(["L2", "G"]);
    // L2 was active and not grouped, so activeLayerId stays L2
    expect(grouped.activeLayerId).toBe("L2");

    const gLayer = grouped.layers[1]!;
    expect(isLayerGroup(grouped, gLayer)).toBe(true);
    expect(gLayer.name).toBe("Overlays");
    // Topmost grouped layer with a pane is L3 → p3
    expect(gLayer.activePaneId).toBe("p3");

    const stack = getStack(grouped, "stack-g")!;
    expect(stack.items.map((item) => item.id)).toEqual(["L1", "L3"]);
    expect(stack.items[0]).toMatchObject({
      id: "L1",
      nodeId: "r1",
      name: "Base",
      world: { x: 10, y: 20 },
      opacity: 0.8,
    });
    expect(stack.items[1]).toMatchObject({
      id: "L3",
      nodeId: "r3",
      name: "HUD",
      follow: false,
      world: { x: 100, y: 120 },
      window: { width: 420, height: 280 },
    });

    // ViewLayer reflects group status
    const view = createLayoutView(grouped);
    expect(view.layerById.get("G")).toMatchObject({ rootKind: "stack", isGroup: true });
    expect(view.layerById.get("L2")).toMatchObject({ rootKind: "pipe", isGroup: false });

    // Undo / Redo exact round-trip
    expect(history.undo()).toBe(true);
    expect(serialize(history.doc)).toBe(serialize(initial));
    expect(history.redo()).toBe(true);
    expect(serialize(history.doc)).toBe(serialize(grouped));
  });

  test("grouping active layer transfers activeLayerId & activePaneId; ungroup composes world & opacity", () => {
    const initial = threeLayerDoc();
    // Group [L1, L2] (L2 is active with activePaneId "p2b"). Remaining: [G, L3]
    const afterGroup = applyCommand(initial, {
      type: "group-layers",
      layerIds: ["L1", "L2"],
      groupLayerId: "G",
      stackId: "stack-g",
      name: "Work",
    });
    expect(validate(afterGroup)).toEqual({ ok: true, errors: [] });
    expect(afterGroup.layers.map((l) => l.id)).toEqual(["G", "L3"]);
    expect(afterGroup.activeLayerId).toBe("G");
    expect(afterGroup.layers[0]!.activePaneId).toBe("p2b");
    expect(getStack(afterGroup, "stack-g")!.activeItemId).toBe("L2");

    // Translate group layer and change its opacity before ungrouping
    const movedAndFaded = applyCommands(afterGroup, [
      { type: "set-layer-world", layerId: "G", world: { x: 100, y: -20 } },
      { type: "set-layer-opacity", layerId: "G", opacity: 0.5 },
    ]).doc;

    const ungrouped = applyCommand(movedAndFaded, {
      type: "ungroup-layers",
      layerId: "G",
    });
    expect(validate(ungrouped)).toEqual({ ok: true, errors: [] });
    expect(ungrouped.layers.map((l) => l.id)).toEqual(["L1", "L2", "L3"]);
    expect(ungrouped.nodes["stack-g"]).toBeUndefined();
    // activeLayerId restored to stack.activeItemId ("L2")
    expect(ungrouped.activeLayerId).toBe("L2");

    const l1 = ungrouped.layers[0]!;
    const l2 = ungrouped.layers[1]!;
    // world composed: L1 (10,20) + G (100,-20) = (110, 0); L2 (40,60) + G (100,-20) = (140, 40)
    expect(l1.world).toEqual({ x: 110, y: 0 });
    expect(l2.world).toEqual({ x: 140, y: 40 });
    // opacity composed: L1 0.8 * 0.5 = 0.4; L2 1.0 * 0.5 = 0.5
    expect(l1.opacity).toBeCloseTo(0.4, 5);
    expect(l2.opacity).toBeCloseTo(0.5, 5);
    expect(l1.activePaneId).toBe("p1");
    expect(l2.activePaneId).toBe("p2b");
  });

  test("single-layer group and validation rejections (detached, empty ungroup invariant)", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L1",
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ kind: "pane", id: "p1" }] },
        },
        {
          id: "L2",
          detached: true,
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [{ kind: "pane", id: "p2" }] },
        },
      ],
      activeLayerId: "L1",
    });

    // Reject detached layer
    expect(
      validateCommand(doc, {
        type: "group-layers",
        layerIds: ["L2"],
        groupLayerId: "G",
        stackId: "st",
      }),
    ).toContain("detached");

    // Single-layer grouping works
    const singleGrouped = applyCommand(doc, {
      type: "group-layers",
      layerIds: ["L1"],
      groupLayerId: "G",
      stackId: "st",
    });
    expect(singleGrouped).not.toBe(doc);
    expect(validate(singleGrouped).ok).toBe(true);
    expect(singleGrouped.layers.map((l) => l.id)).toEqual(["G", "L2"]);

    // Reject ungrouping an empty StackNode if it would leave zero interactive live layers
    const emptyGroupDoc = createLayout({
      layers: [
        {
          id: "G",
          root: { kind: "stack", id: "st-empty", items: [] },
        },
      ],
    });
    expect(validate(emptyGroupDoc).ok).toBe(true);
    expect(validateCommand(emptyGroupDoc, { type: "ungroup-layers", layerId: "G" })).toContain(
      "no interactive live layer",
    );
    expect(applyCommand(emptyGroupDoc, { type: "ungroup-layers", layerId: "G" })).toBe(
      emptyGroupDoc,
    );

    // Removing a group layer removes its StackNode and entire subtree cleanly
    const twoGroups = createLayout({
      layers: [
        {
          id: "L0",
          root: { kind: "pipe", id: "r0", flowAxis: "x", children: [{ kind: "pane", id: "p0" }] },
        },
        {
          id: "G1",
          root: {
            kind: "stack",
            id: "st1",
            items: [
              {
                id: "it1",
                node: {
                  kind: "pipe",
                  id: "gp1",
                  flowAxis: "x",
                  label: "GP1",
                  children: [{ kind: "pane", id: "gp-pane" }],
                },
              },
            ],
          },
        },
      ],
    });
    const afterRemove = applyCommand(twoGroups, { type: "remove-layer", layerId: "G1" });
    expect(validate(afterRemove).ok).toBe(true);
    expect(afterRemove.nodes.st1).toBeUndefined();
    expect(afterRemove.nodes.gp1).toBeUndefined();
    expect(afterRemove.nodes["gp-pane"]).toBeUndefined();
    expect(afterRemove.activeLayerId).toBe("L0");
  });
});

describe("StackNode nested inside a Pipe", () => {
  test("insert-stack, resize-node, geometry bounds, and remove-stack", () => {
    const initial = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A", size: 300 }],
          },
        },
      ],
    });

    const stack = createStack(
      "s-in-pipe",
      [
        { id: "bg", nodeId: "p-bg" },
        {
          id: "fg",
          nodeId: "p-fg",
          opacity: 0.9,
          world: { x: 20, y: 30 },
          window: { width: 220, height: 160 },
        },
      ],
      { label: "StackSlot", size: 480 },
    );

    const inserted = applyCommand(initial, {
      type: "insert-stack",
      parentId: "root",
      index: 1,
      stack,
      nodes: {
        "p-bg": createPane({ id: "p-bg", title: "BG" }),
        "p-fg": createPane({ id: "p-fg", title: "FG" }),
      },
    });
    expect(inserted).not.toBe(initial);
    expect(validate(inserted)).toEqual({ ok: true, errors: [] });
    expect(parentOf(inserted, "s-in-pipe")).toBe("root");
    expect(findNodePosition(inserted, "s-in-pipe")).toEqual({ parentId: "root", index: 1 });
    expect(pathOf(inserted, "p-fg")).toEqual(["root", "s-in-pipe", "p-fg"]);
    expect(isAncestor(inserted, "root", "p-fg")).toBe(true);
    expect(isAncestor(inserted, "s-in-pipe", "p-fg")).toBe(true);
    expect(layerOfNode(inserted, "p-fg")?.id).toBe("L");

    // Resize StackNode inside Pipe
    const resized = applyCommand(inserted, {
      type: "resize-node",
      nodeId: "s-in-pipe",
      size: 600,
    });
    expect(getStack(resized, "s-in-pipe")?.size).toBe(600);

    // Geometry computes stack bounds and item frames
    const geo = computeGeometry(resized, {
      viewportWidth: 1280,
      viewportHeight: 720,
      padding: 8,
      gap: 8,
      headerSize: 34,
    });
    const stackBox = geo.byId.get("s-in-pipe")!;
    expect(stackBox).toBeDefined();
    expect(stackBox.kind).toBe("stack");
    expect(stackBox.width).toBe(600);
    expect(stackBox.x).toBe(8 + 300 + 8); // padding + pane a (300) + gap (8)
    expect(stackBox.stackItems).toHaveLength(2);
    expect(stackBox.stackItems![0]).toMatchObject({
      id: "bg",
      nodeId: "p-bg",
      zIndex: 1,
      opacity: 1,
      frame: { x: stackBox.x, y: stackBox.y, width: 600, height: stackBox.height },
    });
    expect(stackBox.stackItems![1]).toMatchObject({
      id: "fg",
      nodeId: "p-fg",
      zIndex: 2,
      opacity: 0.9,
      frame: { x: stackBox.x + 20, y: stackBox.y + 30, width: 220, height: 160 },
    });
    // Both item panes are in byId and layer.boxes
    const bgBox = geo.byId.get("p-bg")!;
    const fgBox = geo.byId.get("p-fg")!;
    expect(bgBox.width).toBe(600);
    expect(fgBox).toMatchObject({ x: stackBox.x + 20, y: stackBox.y + 30, width: 220, height: 160 });
    expect(geo.layerById.get("L")!.boxes.map((b) => b.id)).toContain("p-fg");

    // Remove StackNode cleans up full subtree
    const removed = applyCommand(resized, { type: "remove-stack", stackId: "s-in-pipe" });
    expect(validate(removed)).toEqual({ ok: true, errors: [] });
    expect(removed.nodes["s-in-pipe"]).toBeUndefined();
    expect(removed.nodes["p-bg"]).toBeUndefined();
    expect(removed.nodes["p-fg"]).toBeUndefined();
  });
});

describe("Pane.stackId overlay stack and stack-item commands", () => {
  test("insert-stack on Pane, insert/move/set/remove-stack-item, geometry & remove-pane cleanup", () => {
    const initial = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "host", title: "Host", size: 500 }],
          },
        },
      ],
    });

    // Attach overlay StackNode to Pane.stackId
    const withOverlay = applyCommand(initial, {
      type: "insert-stack",
      parentId: "host",
      stack: createStack("overlay", []),
    });
    expect(validate(withOverlay)).toEqual({ ok: true, errors: [] });
    expect(withOverlay.nodes.host?.kind === "pane" && withOverlay.nodes.host.stackId).toBe("overlay");
    // Second insert-stack on same pane is rejected
    expect(
      validateCommand(withOverlay, {
        type: "insert-stack",
        parentId: "host",
        stack: createStack("overlay2", []),
      }),
    ).toContain("already has stack");

    // insert-stack-item x2
    const withItems = applyCommands(withOverlay, [
      {
        type: "insert-stack-item",
        stackId: "overlay",
        item: { id: "it1", nodeId: "ov1", name: "Bottom" },
        nodes: { ov1: createPane({ id: "ov1", title: "OV1" }) },
      },
      {
        type: "insert-stack-item",
        stackId: "overlay",
        item: {
          id: "it2",
          nodeId: "ov2",
          name: "Top",
          window: { width: 200, height: 120, state: "maximized" },
        },
        nodes: { ov2: createPane({ id: "ov2", title: "OV2" }) },
      },
    ]).doc;
    expect(validate(withItems)).toEqual({ ok: true, errors: [] });
    expect(getStack(withItems, "overlay")!.items.map((i) => i.id)).toEqual(["it1", "it2"]);

    // move-stack-item (move it1 to top)
    const moved = applyCommand(withItems, {
      type: "move-stack-item",
      stackId: "overlay",
      itemId: "it1",
      index: 1,
    });
    expect(getStack(moved, "overlay")!.items.map((i) => i.id)).toEqual(["it2", "it1"]);
    // No-op move returns same doc reference
    expect(
      applyCommand(moved, {
        type: "move-stack-item",
        stackId: "overlay",
        itemId: "it1",
        index: 1,
      }),
    ).toBe(moved);

    // set-stack-item updates fields and omits defaults; no-op returns same ref
    const patched = applyCommand(moved, {
      type: "set-stack-item",
      stackId: "overlay",
      itemId: "it1",
      patch: {
        name: "HUD",
        opacity: 0.6,
        pointerEvents: "none",
        follow: false,
        world: { x: 12, y: 18 },
        window: { width: 180, height: 100 },
      },
    });
    expect(getStack(patched, "overlay")!.items[1]).toEqual({
      id: "it1",
      nodeId: "ov1",
      name: "HUD",
      opacity: 0.6,
      pointerEvents: "none",
      follow: false,
      world: { x: 12, y: 18 },
      window: { width: 180, height: 100 },
    });
    // Resetting back to defaults omits keys
    const cleared = applyCommand(patched, {
      type: "set-stack-item",
      stackId: "overlay",
      itemId: "it1",
      patch: {
        name: null,
        opacity: null,
        pointerEvents: "auto",
        follow: true,
        world: null,
        window: null,
      },
    });
    expect(getStack(cleared, "overlay")!.items[1]).toEqual({ id: "it1", nodeId: "ov1" });
    // No-op patch returns same reference
    expect(
      applyCommand(cleared, {
        type: "set-stack-item",
        stackId: "overlay",
        itemId: "it1",
        patch: { visible: true, opacity: 1 },
      }),
    ).toBe(cleared);

    // Geometry: overlay StackNode matches host pane's body rect; maximized item fills stack box
    const geo = computeGeometry(patched, {
      viewportWidth: 1000,
      viewportHeight: 600,
      padding: 8,
      headerSize: 34,
    });
    const hostBox = geo.byId.get("host")!;
    const overlayBox = geo.byId.get("overlay")!;
    expect(hostBox.overlayStackId).toBe("overlay");
    expect(overlayBox).toMatchObject({
      kind: "stack",
      parentId: "host",
      x: hostBox.body!.x,
      y: hostBox.body!.y,
      width: hostBox.body!.width,
      height: hostBox.body!.height,
    });
    // Maximized item it2 fills overlayBox exactly
    expect(overlayBox.stackItems![0]!.frame).toEqual({
      x: overlayBox.x,
      y: overlayBox.y,
      width: overlayBox.width,
      height: overlayBox.height,
    });
    // Windowed item it1 positioned relative to overlayBox
    expect(overlayBox.stackItems![1]!.frame).toEqual({
      x: overlayBox.x + 12,
      y: overlayBox.y + 18,
      width: 180,
      height: 100,
    });
    expect(geo.layerById.get("L")!.boxes.map((b) => b.id)).toContain("ov1");
    expect(geo.layerById.get("L")!.boxes.map((b) => b.id)).toContain("ov2");

    // remove-stack-item removes item and its subtree
    const afterRemoveItem = applyCommand(patched, {
      type: "remove-stack-item",
      stackId: "overlay",
      itemId: "it1",
    });
    expect(validate(afterRemoveItem)).toEqual({ ok: true, errors: [] });
    expect(afterRemoveItem.nodes.ov1).toBeUndefined();
    expect(getStack(afterRemoveItem, "overlay")!.items.map((i) => i.id)).toEqual(["it2"]);

    // remove-pane on host pane deletes overlay stack + remaining overlay panes cleanly
    const afterRemovePane = applyCommand(afterRemoveItem, {
      type: "remove-pane",
      paneId: "host",
    });
    expect(validate(afterRemovePane)).toEqual({ ok: true, errors: [] });
    expect(afterRemovePane.nodes.host).toBeUndefined();
    expect(afterRemovePane.nodes.overlay).toBeUndefined();
    expect(afterRemovePane.nodes.ov2).toBeUndefined();
  });
});

describe("Recursive nesting and branch protocol with StackNode", () => {
  test("StackNode → Pipe → StackNode → Pane.stackId → StackNode → Pipe → Pane", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L-deep",
          root: {
            kind: "stack",
            id: "s-outer",
            label: "OuterStack",
            items: [
              {
                id: "outer-item",
                node: {
                  kind: "pipe",
                  id: "pipe-mid",
                  flowAxis: "x",
                  label: "MidPipe",
                  children: [
                    {
                      kind: "stack",
                      id: "s-mid",
                      label: "MidStack",
                      size: 400,
                      items: [
                        {
                          id: "mid-item",
                          node: {
                            kind: "pane",
                            id: "pane-host",
                            title: "HostPane",
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });

    // Attach an inner overlay StackNode containing a Pipe + Pane to pane-host
    const deep = applyCommand(doc, {
      type: "insert-stack",
      parentId: "pane-host",
      stack: createStack("s-inner", [{ id: "inner-item", nodeId: "pipe-leaf" }]),
      nodes: {
        "pipe-leaf": createPipe({
          id: "pipe-leaf",
          flowAxis: "y",
          label: "LeafPipe",
          children: ["pane-leaf"],
        }),
        "pane-leaf": createPane({ id: "pane-leaf", title: "DeepLeaf" }),
      },
    });

    assertValid(deep);
    expect(pathOf(deep, "pane-leaf")).toEqual([
      "s-outer",
      "pipe-mid",
      "s-mid",
      "pane-host",
      "s-inner",
      "pipe-leaf",
      "pane-leaf",
    ]);
    expect(isAncestor(deep, "s-outer", "pane-leaf")).toBe(true);
    expect(isAncestor(deep, "pane-host", "pane-leaf")).toBe(true);
    expect(layerNodeIds(deep, "L-deep")).toEqual([
      "s-outer",
      "pipe-mid",
      "s-mid",
      "pane-host",
      "s-inner",
      "pipe-leaf",
      "pane-leaf",
    ]);
    expect(layerPaneIds(deep, "L-deep")).toEqual(["pane-host", "pane-leaf"]);

    const geo = computeGeometry(deep, { viewportWidth: 1280, viewportHeight: 720 });
    for (const id of [
      "s-outer",
      "pipe-mid",
      "s-mid",
      "pane-host",
      "s-inner",
      "pipe-leaf",
      "pane-leaf",
    ]) {
      expect(geo.byId.get(id)).toBeDefined();
    }
    expect(geo.layerById.get("L-deep")!.boxes.length).toBe(7);

    // Branch serialization, parsing, validation, remapping & import of s-mid subtree
    const payload = serializeBranch(deep, "s-mid")!;
    expect(payload).not.toBeNull();
    expect(payload.rootKind).toBe("stack");
    expect(Object.keys(payload.nodes).sort()).toEqual([
      "pane-host",
      "pane-leaf",
      "pipe-leaf",
      "s-inner",
      "s-mid",
    ]);

    const parsed = parseBranchPayload(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(validateBranchPayload(parsed.payload).ok).toBe(true);

    // Import remapped StackNode branch into a separate document's root Pipe
    const targetDoc = createLayout({
      layers: [
        {
          id: "T",
          root: {
            kind: "pipe",
            id: "t-root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "t-pane" }],
          },
        },
      ],
    });
    const remapped = remapBranchIds(targetDoc, parsed.payload);
    expect(remapped.rootId).toBe("import-stack-1");
    const remappedRoot = remapped.nodes[remapped.rootId] as StackNode;
    expect(remappedRoot.items[0]!.id).toBe("import-item-1");
    expect(remappedRoot.items[0]!.nodeId).toBe("import-pane-1");

    const plan = planBranchImport(targetDoc, parsed.payload, { parentId: "t-root", index: 1 });
    expect(plan).not.toBeNull();
    const afterImport = applyCommands(targetDoc, plan!.commands).doc;
    expect(validate(afterImport)).toEqual({ ok: true, errors: [] });
    expect(afterImport.nodes[plan!.rootId]?.kind).toBe("stack");
    expect(afterImport.layers[0]!.activePaneId).toBe(plan!.focusPaneId);
  });
});
