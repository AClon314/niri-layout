import { describe, expect, test } from "bun:test";
import {
  DEFAULT_BOUNDS,
  LAYOUT_VERSION,
  applyCommand,
  applyCommands,
  clampPipeSize,
  createHistory,
  createLayout,
  currentPane,
  describeCommand,
  isFocusCommand,
  isRuntimeCommand,
  layerRootPipe,
  resolveBounds,
  sameDoc,
  repair,
  resolvePipeTraits,
  serialize,
  validate,
  validateCommand,
  type CommandBounds,
  type Layer,
  type LayoutCommand,
  type LayoutDoc,
  type LayerWindow,
  type LayoutNode,
  type Pane,
  type Pipe,
  type Size,
} from "../src/index.ts";

function pane(
  id: string,
  extra: { title?: string; size?: Size; minWidth?: number; minHeight?: number } = {},
): Pane {
  return { kind: "pane", id, ...extra };
}

function baseDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pipe", id: "p1", flowAxis: "y", children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] },
            { kind: "pipe", id: "p2", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
            {
              kind: "pipe",
              id: "g1",
              flowAxis: "y",
              size: 320,
              label: "Editors",
              color: "teal",
              children: [{ kind: "pane", id: "e" }, { kind: "pane", id: "f" }],
            },
          ],
        },
      },
    ],
  });
}

/** root → outer(y) → inner(x) → [a, b], plus sink(y) → [c]. */
function nestedDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            {
              kind: "pipe",
              id: "outer",
              flowAxis: "y",
              children: [{ kind: "pipe", id: "inner", flowAxis: "x", children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] }],
            },
            { kind: "pipe", id: "sink", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
          ],
        },
      },
    ],
  });
}

const emptyRootDoc: LayoutDoc = {
  version: LAYOUT_VERSION,
  layers: [{ id: "L", rootId: "root", activePaneId: null }],
  nodes: { root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } },
  activeLayerId: "L",
};

const singlePaneDoc: LayoutDoc = {
  version: LAYOUT_VERSION,
  layers: [{ id: "L", rootId: "root", activePaneId: "a" }],
  nodes: {
    root: { kind: "pipe", id: "root", flowAxis: "x", children: ["a"] },
    a: { kind: "pane", id: "a" },
  },
  activeLayerId: "L",
};

const singleGroupDoc: LayoutDoc = {
  version: LAYOUT_VERSION,
  layers: [{ id: "L", rootId: "root", activePaneId: "x" }],
  nodes: {
    root: { kind: "pipe", id: "root", flowAxis: "x", children: ["g", "p"] },
    g: { kind: "pipe", id: "g", flowAxis: "y", label: "Group", children: ["x"] },
    p: { kind: "pipe", id: "p", flowAxis: "y", children: [] },
    x: { kind: "pane", id: "x" },
  },
  activeLayerId: "L",
};

function threeLayerDoc(): LayoutDoc {
  return createLayout({
    layers: ["l0", "l1", "l2"].map((layerId, index) => ({
      id: layerId,
      root: {
        kind: "pipe" as const,
        id: `r${index}`,
        flowAxis: "x" as const,
        children: [{ kind: "pane" as const, id: `p${index}` }],
      },
    })),
  });
}

/** Incoming nodes for an `insert-layer` command (root pipe + one pane). */
function overlayLayer(id = "overlay", paneId = "op"): { layer: Layer; nodes: Record<string, LayoutNode> } {
  return {
    layer: { id, rootId: `${id}-root`, activePaneId: paneId },
    nodes: {
      [`${id}-root`]: { kind: "pipe", id: `${id}-root`, flowAxis: "y", children: [paneId] },
      [paneId]: pane(paneId),
    },
  };
}

describe("bounds and predicates", () => {
  test("resolveBounds merges overrides and clampPipeSize clamps", () => {
    expect(resolveBounds()).toEqual(DEFAULT_BOUNDS);
    expect(resolveBounds({ minPipeSize: 10 })).toEqual({ ...DEFAULT_BOUNDS, minPipeSize: 10 });
    expect(clampPipeSize(50, DEFAULT_BOUNDS)).toBe(160);
    expect(clampPipeSize(5000, DEFAULT_BOUNDS)).toBe(2400);
    expect(clampPipeSize(Number.NaN, DEFAULT_BOUNDS)).toBe(420);
    expect(clampPipeSize(300, DEFAULT_BOUNDS)).toBe(300);
  });

  test("isFocusCommand/isRuntimeCommand/sameDoc", () => {
    expect(isFocusCommand({ type: "focus-pane", paneId: "a" })).toBe(true);
    expect(isFocusCommand({ type: "focus-layer", layerId: "L" })).toBe(true);
    expect(isFocusCommand({ type: "remove-pane", paneId: "a" })).toBe(false);

    expect(isRuntimeCommand({ type: "scroll", pipeId: "root", left: 1, top: 2 })).toBe(true);
    expect(isRuntimeCommand({ type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "flow", value: "tabs" }] })).toBe(false);

    const doc = baseDoc();
    expect(sameDoc(doc, doc)).toBe(true);
    expect(sameDoc(doc, baseDoc())).toBe(false);
  });

  test("layerRootPipe/currentPane", () => {
    const doc = baseDoc();
    expect(layerRootPipe(doc, "L")?.id).toBe("root");
    expect(layerRootPipe(doc, "missing")).toBeNull();
    expect(currentPane(doc)).toBe("a");
  });
});

describe("insert-pane", () => {
  test("inserts into a pipe and clamps the index", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "insert-pane", pane: pane("x"), parentId: "p1", index: 1 });
    expect(next).not.toBe(doc);
    expect((next.nodes.p1 as Pipe).children).toEqual(["a", "x", "b"]);
    expect(next.nodes.x).toEqual({ kind: "pane", id: "x" });
    // An existing focus is kept.
    expect(next.layers[0]!.activePaneId).toBe("a");

    expect((applyCommand(doc, { type: "insert-pane", pane: pane("y"), parentId: "p1", index: 99 }).nodes.p1 as Pipe).children).toEqual([
      "a",
      "b",
      "y",
    ]);
    expect((applyCommand(doc, { type: "insert-pane", pane: pane("z"), parentId: "p1", index: -5 }).nodes.p1 as Pipe).children).toEqual([
      "z",
      "a",
      "b",
    ]);
    expect((applyCommand(doc, { type: "insert-pane", pane: pane("w"), parentId: "p1" }).nodes.p1 as Pipe).children).toEqual([
      "a",
      "b",
      "w",
    ]);
  });

  test("takes focus when the layer has none", () => {
    const next = applyCommand(emptyRootDoc, { type: "insert-pane", pane: pane("x"), parentId: "root" });
    expect(next.layers[0]!.activePaneId).toBe("x");
  });

  test("inserts into a labelled pipe group and preserves its metadata", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "insert-pane", pane: pane("x"), parentId: "g1" });
    const group = next.nodes.g1 as Pipe;
    expect(group.children).toEqual(["e", "f", "x"]);
    expect(group.label).toBe("Editors");
    expect(group.color).toBe("teal");
    expect(group.size).toBe(320);
    expect(next.layers[0]!.activePaneId).toBe("a");
  });
});

describe("remove-pane", () => {
  test("removes from a two-pane group and ungroups the remaining sibling into the parent", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "remove-pane", paneId: "a" });
    expect(next.nodes.a).toBeUndefined();
    expect(next.nodes.p1).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "p2", "g1"]);
    expect(next.layers[0]!.activePaneId).toBe("b");
  });

  test("keeps focus when another pane was active and flattens its singleton source", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "remove-pane", paneId: "b" });
    expect(next.nodes.p1).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["a", "p2", "g1"]);
    expect(next.layers[0]!.activePaneId).toBe("a");
  });

  test("prunes an emptied non-root pipe unless keepEmptyPipes is set", () => {
    const doc = baseDoc();
    const pruned = applyCommand(doc, { type: "remove-pane", paneId: "c" });
    expect((pruned.nodes.root as Pipe).children).toEqual(["p1", "g1"]);
    expect(pruned.nodes.p2).toBeUndefined();

    const kept = applyCommand(doc, { type: "remove-pane", paneId: "c" }, { keepEmptyPipes: true });
    expect(kept.nodes.p2).toEqual({ kind: "pipe", id: "p2", flowAxis: "y", children: [], label: "Group 2" });
    expect((kept.nodes.root as Pipe).children).toEqual(["p1", "p2", "g1"]);
  });

  test("ungroups a labelled two-pane group when one pane leaves (size propagated)", () => {
    const doc = baseDoc();
    const noE = applyCommand(doc, { type: "remove-pane", paneId: "e" });
    expect(noE.nodes.g1).toBeUndefined();
    expect((noE.nodes.root as Pipe).children).toEqual(["p1", "p2", "f"]);
    // Cross-axis promotion keeps the former group's width on the surviving pane.
    expect((noE.nodes.f as Pane).size).toBe(320);

    const noF = applyCommand(doc, { type: "remove-pane", paneId: "f" });
    expect(noF.nodes.g1).toBeUndefined();
    expect((noF.nodes.root as Pipe).children).toEqual(["p1", "p2", "e"]);
    expect(noF.layers[0]!.activePaneId).toBe("a");
  });

  test("keeps an emptied labelled pipe only when keepEmptyPipes is set", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "g1",
                flowAxis: "y",
                size: 320,
                label: "Editors",
                color: "teal",
                children: [{ kind: "pane", id: "f" }],
              },
            ],
          },
        },
      ],
    });
    const pruned = applyCommand(doc, { type: "remove-pane", paneId: "f" });
    expect(pruned.nodes.g1).toBeUndefined();
    expect((pruned.nodes.root as Pipe).children).toEqual([]);
    const kept = applyCommand(doc, { type: "remove-pane", paneId: "f" }, { keepEmptyPipes: true });
    expect(kept.nodes.g1).toEqual({
      kind: "pipe",
      id: "g1",
      flowAxis: "y",
      children: [],
      size: 320,
      label: "Editors",
      color: "teal",
    });
  });

  test("clears layer focus when the last pane is removed", () => {
    const next = applyCommand(singlePaneDoc, { type: "remove-pane", paneId: "a" });
    expect((next.nodes.root as Pipe).children).toEqual([]);
    expect(next.layers[0]!.activePaneId).toBeNull();
  });
});

describe("move-pane", () => {
  test("reorders inside one pipe using post-removal indices", () => {
    const doc = baseDoc();
    expect((applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "p1", index: 1 }).nodes.p1 as Pipe).children).toEqual(["b", "a"]);
    expect((applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "p1", index: 2 }).nodes.p1 as Pipe).children).toEqual(["b", "a"]);
    expect((applyCommand(doc, { type: "move-pane", paneId: "b", parentId: "p1", index: 0 }).nodes.p1 as Pipe).children).toEqual(["b", "a"]);
    // index 0 / -1 after removing `a` both land on 0, which is a no-op.
    expect(applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "p1", index: 0 })).toBe(doc);
    expect(applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "p1", index: -1 })).toBe(doc);
    expect(applyCommand(doc, { type: "move-pane", paneId: "b", parentId: "p1", index: 1 })).toBe(doc);
  });

  test("moves across pipes, ungroups the singleton source and moves focus", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "p2", index: 1 });
    expect(next.nodes.p1).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "p2", "g1"]);
    expect((next.nodes.p2 as Pipe).children).toEqual(["c", "a"]);
    expect(next.layers[0]!.activePaneId).toBe("a");
  });

  test("honours keepEmptyPipes when the source pipe empties", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "move-pane", paneId: "c", parentId: "p1", index: 0 }, { keepEmptyPipes: true });
    expect(next.nodes.p2).toEqual({ kind: "pipe", id: "p2", flowAxis: "y", children: [], label: "Group 2" });
    expect((next.nodes.root as Pipe).children).toEqual(["p1", "p2", "g1"]);
  });

  test("prunes the source pipe when the last pane leaves", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "move-pane", paneId: "c", parentId: "p1", index: 0 });
    expect(next.nodes.p2).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["p1", "g1"]);
    expect((next.nodes.p1 as Pipe).children).toEqual(["c", "a", "b"]);
  });

  test("moves a pane into a labelled pipe group and flattens the source", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "g1" });
    expect((next.nodes.g1 as Pipe).children).toEqual(["e", "f", "a"]);
    expect(next.nodes.p1).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "p2", "g1"]);
    expect(next.layers[0]!.activePaneId).toBe("a");

    const grouped = applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "g1", index: 0 });
    expect((grouped.nodes.g1 as Pipe).children).toEqual(["a", "e", "f"]);
  });

  test("moves panes between nested pipes and groups", () => {
    const doc = baseDoc();
    const toPipe = applyCommand(doc, { type: "move-pane", paneId: "e", parentId: "p2", index: 0 });
    expect((toPipe.nodes.p2 as Pipe).children).toEqual(["e", "c"]);
    expect(toPipe.nodes.g1).toBeUndefined();
    expect((toPipe.nodes.root as Pipe).children).toEqual(["p1", "p2", "f"]);
    expect((toPipe.nodes.f as Pane).size).toBe(320);
    expect(toPipe.layers[0]!.activePaneId).toBe("e");

    const toGroup = applyCommand(doc, { type: "move-pane", paneId: "e", parentId: "g1", index: 1 });
    expect((toGroup.nodes.g1 as Pipe).children).toEqual(["f", "e"]);
    expect(toGroup.layers[0]!.activePaneId).toBe("e");
  });

  test("removes the source pipe when its last pane moves out", () => {
    const next = applyCommand(singleGroupDoc, { type: "move-pane", paneId: "x", parentId: "p", index: 0 });
    expect(next.nodes.g).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["p"]);
    expect((next.nodes.p as Pipe).children).toEqual(["x"]);
    expect(next.layers[0]!.activePaneId).toBe("x");
  });
});

describe("focus-pane", () => {
  test("sets layer focus, the active layer and leaves nodes untouched", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "focus-pane", paneId: "e" });
    expect(next.layers[0]!.activePaneId).toBe("e");
    expect(next.activeLayerId).toBe("L");
    expect(next.nodes).toBe(doc.nodes);
  });

  test("is a no-op when the pane is already focused and active", () => {
    const doc = baseDoc();
    expect(applyCommand(doc, { type: "focus-pane", paneId: "a" })).toBe(doc);
    expect(applyCommand(doc, { type: "focus-pane", paneId: "a" })).toBe(doc);
  });
});

describe("resize-node / set-node-size", () => {
  test("resize-node clamps through the command bounds", () => {
    const doc = baseDoc();
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 500 }).nodes.p1 as Pipe).size).toBe(500);
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 5000 }).nodes.p1 as Pipe).size).toBe(2400);
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 5 }).nodes.p1 as Pipe).size).toBe(160);
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 5 }, { minPipeSize: 200 }).nodes.p1 as Pipe).size).toBe(200);
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 0 }).nodes.p1 as Pipe).size).toBe(160);
    // Non-finite sizes are rejected before clamping (see invalid commands).
    expect(applyCommand(doc, { type: "resize-node", nodeId: "p1", size: Number.NaN })).toBe(doc);
    // Panes are resized through the same clamp (unit = the command's bounds).
    expect((applyCommand(doc, { type: "resize-node", nodeId: "a", size: 300 }).nodes.a as Pane).size).toBe(300);
  });

  test("set-node-size accepts fit/fill and returns the same doc for no-ops", () => {
    const doc = baseDoc();
    expect((applyCommand(doc, { type: "set-node-size", nodeId: "a", size: "fit" }).nodes.a as Pane).size).toBe("fit");
    expect((applyCommand(doc, { type: "set-node-size", nodeId: "p1", size: "fill" }).nodes.p1 as Pipe).size).toBe("fill");
    expect((applyCommand(doc, { type: "set-node-size", nodeId: "g1", size: 300 }).nodes.g1 as Pipe).size).toBe(300);

    const withSize = applyCommand(doc, { type: "set-node-size", nodeId: "a", size: 200 });
    expect(applyCommand(withSize, { type: "set-node-size", nodeId: "a", size: 200 })).toBe(withSize);
    // null clears the explicit token back to the implicit default.
    const cleared = applyCommand(withSize, { type: "set-node-size", nodeId: "a", size: null });
    expect((cleared.nodes.a as Pane).size).toBeUndefined();
    expect(applyCommand(cleared, { type: "set-node-size", nodeId: "a", size: null })).toBe(cleared);
    expect(validateCommand(doc, { type: "set-node-size", nodeId: "a", size: "bogus" as never })).toContain(
      "set-node-size",
    );
  });
});

describe("set-pipe-flow", () => {
  test("sets and clears the fill flag", () => {
    const doc = baseDoc();
    const filled = applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] });
    expect((filled.nodes.p1 as Pipe).flow).toBe("tabs");
    const scrolled = applyCommand(filled, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "scroll" }] });
    expect((scrolled.nodes.p1 as Pipe).flow).toBe("scroll");
    expect(applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "scroll" }] })).toBe(doc);
    const reset = applyCommand(filled, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: null }] });
    expect((reset.nodes.p1 as Pipe).flow).toBeNull();
  });
});

describe("set-pipe-meta", () => {
  test("sets, updates and clears label and colour", () => {
    const doc = baseDoc();
    const labelled = applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "Files" }, { trait: "color", value: "blue" }] });
    const p1 = labelled.nodes.p1 as Pipe;
    expect(p1.label).toBe("Files");
    expect(p1.color).toBe("blue");
    expect(p1.children).toEqual(["a", "b"]);
    expect(p1.flowAxis).toBe("y");

    const relabelled = applyCommand(labelled, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "Sources" }] });
    expect((relabelled.nodes.p1 as Pipe).label).toBe("Sources");
    expect((relabelled.nodes.p1 as Pipe).color).toBe("blue");

    const cleared = applyCommand(relabelled, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: null }, { trait: "color", value: null }] });
    // label: null resets to a fresh default pipeName; a pipe is never nameless.
    expect((cleared.nodes.p1 as Pipe).label).toBe("Group 3");
    expect((cleared.nodes.p1 as Pipe).color).toBeUndefined();
    expect("color" in (cleared.nodes.p1 as Pipe)).toBe(false);
    expect(applyCommand(cleared, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: null }, { trait: "color", value: null }] })).toBe(cleared);
  });

  test("is a no-op when values do not change", () => {
    const doc = baseDoc();
    expect(applyCommand(doc, { type: "set-pipe-traits", pipeId: "g1", patches: [{ trait: "label", value: "Editors" }, { trait: "color", value: "teal" }] })).toBe(doc);
    expect(applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "Group 1" }] })).toBe(doc);
    expect(applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: null }] })).not.toBe(doc);
    expect(applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [] })).toBe(doc);
  });
});

describe("insert-pipe", () => {
  test("registers panes atomically and inserts at the clamped index", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "y", flow: "tabs", label: "New", color: "red", children: ["x", "y"] },
      parentId: "root",
      index: 1,
      panes: [pane("y", { title: "Y" }), pane("x")],
    });

    expect((next.nodes.root as Pipe).children).toEqual(["p1", "np", "p2", "g1"]);
    expect(next.nodes.np).toEqual({
      kind: "pipe",
      id: "np",
      flowAxis: "y",
      flow: "tabs",
      label: "New",
      color: "red",
      children: ["x", "y"],
    });
    expect(next.nodes.x).toEqual({ kind: "pane", id: "x" });
    expect(next.nodes.y).toEqual({ kind: "pane", id: "y", title: "Y" });
    expect(next.layers[0]!.activePaneId).toBe("a");

    const appended = applyCommand(emptyRootDoc, {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["x"] },
      parentId: "root",
      panes: [pane("x")],
    });
    expect((appended.nodes.root as Pipe).children).toEqual(["np"]);
    expect(appended.layers[0]!.activePaneId).toBe("x");
  });
});

describe("remove-pipe", () => {
  test("removes the whole subtree and repairs layer focus", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "remove-pipe", pipeId: "p1" });
    expect(next.nodes.p1).toBeUndefined();
    expect(next.nodes.a).toBeUndefined();
    expect(next.nodes.b).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["p2", "g1"]);
    expect(next.layers[0]!.activePaneId).toBe("c");
  });

  test("removes a labelled pipe group with its metadata and children", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, { type: "remove-pipe", pipeId: "g1" });
    expect(next.nodes.g1).toBeUndefined();
    expect(next.nodes.e).toBeUndefined();
    expect(next.nodes.f).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["p1", "p2"]);
  });

  test("honours keepEmptyPipes for the parent chain", () => {
    const next = applyCommand(nestedDoc(), { type: "remove-pipe", pipeId: "inner" }, { keepEmptyPipes: true });
    expect(next.nodes.inner).toBeUndefined();
    expect(next.nodes.outer).toEqual({ kind: "pipe", id: "outer", flowAxis: "y", children: [], label: "Group 1" });
    expect((next.nodes.root as Pipe).children).toEqual(["outer", "sink"]);
  });

  test("prunes the parent chain when it becomes empty", () => {
    const next = applyCommand(nestedDoc(), { type: "remove-pipe", pipeId: "inner" });
    expect(next.nodes.inner).toBeUndefined();
    expect(next.nodes.outer).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["sink"]);
    expect(next.layers[0]!.activePaneId).toBe("c");
  });

  test("clears focus when the layer becomes empty", () => {
    const next = applyCommand(nestedDoc(), { type: "remove-pipe", pipeId: "outer" });
    expect((next.nodes.root as Pipe).children).toEqual(["sink"]);
    // sink/c still exist, so focus falls back to c.
    expect(next.layers[0]!.activePaneId).toBe("c");

    const empty = applyCommand(next, { type: "remove-pipe", pipeId: "sink" });
    expect((empty.nodes.root as Pipe).children).toEqual([]);
    expect(empty.layers[0]!.activePaneId).toBeNull();
  });
});

describe("move-pipe", () => {
  test("reindexes inside the parent", () => {
    const doc = baseDoc();
    expect((applyCommand(doc, { type: "move-pipe", pipeId: "p1", parentId: "root", index: 2 }).nodes.root as Pipe).children).toEqual([
      "p2",
      "g1",
      "p1",
    ]);
    expect((applyCommand(doc, { type: "move-pipe", pipeId: "p2", parentId: "root", index: 0 }).nodes.root as Pipe).children).toEqual([
      "p2",
      "p1",
      "g1",
    ]);
    expect((applyCommand(doc, { type: "move-pipe", pipeId: "p1", parentId: "root", index: 99 }).nodes.root as Pipe).children).toEqual([
      "p2",
      "g1",
      "p1",
    ]);
    expect(applyCommand(doc, { type: "move-pipe", pipeId: "p1", parentId: "root", index: 0 })).toBe(doc);
  });

  test("moves a pipe to another parent and prunes the emptied source", () => {
    const next = applyCommand(nestedDoc(), { type: "move-pipe", pipeId: "inner", parentId: "root", index: 1 });
    expect(next.nodes.outer).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["inner", "sink"]);
  });

  test("rejects moves into the pipe's own subtree", () => {
    const doc = nestedDoc();
    expect(validateCommand(doc, { type: "move-pipe", pipeId: "outer", parentId: "inner" })).toContain("itself");
    expect(applyCommand(doc, { type: "move-pipe", pipeId: "outer", parentId: "inner" })).toBe(doc);
  });
});

describe("layers", () => {
  test("insert-layer registers nodes, becomes active and can repair focus", () => {
    const doc = baseDoc();
    const { layer, nodes } = overlayLayer();
    const next = applyCommand(doc, { type: "insert-layer", layer, nodes });

    expect(next.layers.map((item) => item.id)).toEqual(["L", "overlay"]);
    expect(next.activeLayerId).toBe("overlay");
    expect(next.layers[1]!.activePaneId).toBe("op");
    expect(next.layers[1]!.visible).toBeUndefined();
    expect(next.nodes.op).toEqual({ kind: "pane", id: "op" });
    expect((next.nodes["overlay-root"] as Pipe).children).toEqual(["op"]);
  });

  test("insert-layer picks the first pane when activePaneId is null", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "insert-layer",
      layer: { id: "overlay", rootId: "overlay-root", activePaneId: null },
      nodes: overlayLayer().nodes,
    });
    expect(next.layers[1]!.activePaneId).toBe("op");
  });

  test("cross-layer pane moves repair the source layer focus", () => {
    const doc = baseDoc();
    const { layer, nodes } = overlayLayer();
    const inserted = applyCommand(doc, { type: "insert-layer", layer, nodes });
    expect(inserted.activeLayerId).toBe("overlay");

    const moved = applyCommand(inserted, { type: "move-pane", paneId: "op", parentId: "p1", index: 0 });
    expect((moved.nodes["overlay-root"] as Pipe).children).toEqual([]);
    // Target layer focus follows the pane, source layer focus is repaired.
    expect(moved.layers[0]!.activePaneId).toBe("op");
    expect(moved.layers[1]!.activePaneId).toBeNull();
    expect(moved.activeLayerId).toBe("L");
  });

  test("cross-layer pipe moves repair the source layer focus", () => {
    const doc = baseDoc();
    const { layer, nodes } = overlayLayer();
    const inserted = applyCommand(doc, { type: "insert-layer", layer, nodes });

    const moved = applyCommand(inserted, { type: "move-pipe", pipeId: "p1", parentId: "overlay-root", index: 0 });
    expect((moved.nodes["overlay-root"] as Pipe).children).toEqual(["p1", "op"]);
    expect((moved.nodes.root as Pipe).children).toEqual(["p2", "g1"]);
    // `a` moved away with p1, so the base layer falls back to its first pane.
    expect(moved.layers[0]!.activePaneId).toBe("c");
    expect(moved.layers[1]!.activePaneId).toBe("op");
  });

  test("insert-layer rejects focus that belongs to another layer", () => {
    const doc = baseDoc();
    const { nodes } = overlayLayer();
    const command: LayoutCommand = {
      type: "insert-layer",
      layer: { id: "overlay", rootId: "overlay-root", activePaneId: "a" },
      nodes,
    };
    expect(validateCommand(doc, command)).toContain("activePaneId must belong");
    expect(applyCommand(doc, command)).toBe(doc);
  });

  test("remove-layer removes its nodes and picks a new active layer", () => {
    const doc = baseDoc();
    const { layer, nodes } = overlayLayer();
    const inserted = applyCommand(doc, { type: "insert-layer", layer, nodes });
    const next = applyCommand(inserted, { type: "remove-layer", layerId: "overlay" });
    expect(next.layers.map((item) => item.id)).toEqual(["L"]);
    expect(next.activeLayerId).toBe("L");
    expect(next.nodes.op).toBeUndefined();
    expect(next.nodes["overlay-root"]).toBeUndefined();
  });

  test("move-layer clamps and normalizes indices", () => {
    const doc = threeLayerDoc();
    expect(applyCommand(doc, { type: "move-layer", layerId: "l0", index: 2 }).layers.map((l) => l.id)).toEqual(["l1", "l2", "l0"]);
    expect(applyCommand(doc, { type: "move-layer", layerId: "l2", index: 0 }).layers.map((l) => l.id)).toEqual(["l2", "l0", "l1"]);
    expect(applyCommand(doc, { type: "move-layer", layerId: "l1", index: 99 }).layers.map((l) => l.id)).toEqual(["l0", "l2", "l1"]);
    expect(applyCommand(doc, { type: "move-layer", layerId: "l0", index: 0 })).toBe(doc);
    expect(applyCommand(doc, { type: "move-layer", layerId: "l1", index: 1 })).toBe(doc);
  });

  test("focus-layer and set-layer-visible", () => {
    const doc = threeLayerDoc();
    const focused = applyCommand(doc, { type: "focus-layer", layerId: "l0" });
    expect(focused.activeLayerId).toBe("l0");
    expect(applyCommand(focused, { type: "focus-layer", layerId: "l0" })).toBe(focused);

    const hidden = applyCommand(doc, { type: "set-layer-visible", layerId: "l1", visible: false });
    expect(hidden.layers[1]!.visible).toBe(false);
    expect(validateCommand(hidden, { type: "focus-layer", layerId: "l1" })).toContain(
      "hidden or detached",
    );
    expect(applyCommand(hidden, { type: "focus-layer", layerId: "l1" })).toBe(hidden);
    const shown = applyCommand(hidden, { type: "set-layer-visible", layerId: "l1", visible: true });
    expect(shown.layers[1]!.visible).toBeUndefined();
    // Showing does not steal focus from the current active layer.
    expect(shown.activeLayerId).toBe(doc.activeLayerId);
    expect(applyCommand(hidden, { type: "set-layer-visible", layerId: "l1", visible: false })).toBe(hidden);
  });

  test("hiding the active layer falls back to the topmost live layer; hiding the last live layer is rejected", () => {
    const doc = threeLayerDoc();
    expect(doc.activeLayerId).toBe("l2");
    const hideTop = applyCommand(doc, { type: "set-layer-visible", layerId: "l2", visible: false });
    expect(hideTop.activeLayerId).toBe("l1");
    const hideNext = applyCommand(hideTop, { type: "set-layer-visible", layerId: "l1", visible: false });
    expect(hideNext.activeLayerId).toBe("l0");
    expect(
      validateCommand(hideNext, { type: "set-layer-visible", layerId: "l0", visible: false }),
    ).toContain("no interactive live layer");
    expect(applyCommand(hideNext, { type: "set-layer-visible", layerId: "l0", visible: false })).toBe(hideNext);
    // Hidden layers keep their own activePaneId and never become active.
    const updated = applyCommand(hideNext, { type: "focus-pane", paneId: "p2" });
    expect(updated.activeLayerId).toBe("l0");
    expect(updated.layers[2]!.activePaneId).toBe("p2");
  });

  test("insert-layer with visible:false preserves the current active layer and index inserts anywhere", () => {
    const doc = baseDoc();
    const { nodes } = overlayLayer("hidden-overlay");
    const hidden = applyCommand(doc, {
      type: "insert-layer",
      index: 0,
      layer: { id: "hidden-overlay", rootId: "hidden-overlay-root", activePaneId: null, visible: false },
      nodes,
    });
    expect(hidden.layers.map((layer) => layer.id)).toEqual(["hidden-overlay", "L"]);
    expect(hidden.layers[0]!.visible).toBe(false);
    expect(hidden.activeLayerId).toBe("L");
    expect(validateCommand(doc, {
      type: "insert-layer",
      index: Number.NaN,
      layer: { id: "hidden-overlay", rootId: "hidden-overlay-root", activePaneId: null },
      nodes,
    })).toContain("index must be finite");
  });

  test("remove-layer cannot remove the last live layer", () => {
    const doc = createLayout({
      layers: [
        { id: "hidden", visible: false, root: { kind: "pipe", id: "rh", flowAxis: "x", children: [] } },
        { id: "live", root: { kind: "pipe", id: "rl", flowAxis: "x", children: [{ kind: "pane", id: "a" }] } },
      ],
    });
    expect(validateCommand(doc, { type: "remove-layer", layerId: "live" })).toContain(
      "no interactive live layer",
    );
    expect(applyCommand(doc, { type: "remove-layer", layerId: "live" })).toBe(doc);
    const withoutHidden = applyCommand(doc, { type: "remove-layer", layerId: "hidden" });
    expect(withoutHidden.layers.map((layer) => layer.id)).toEqual(["live"]);
  });

  test("set-layer-detached toggles and removes the flag", () => {
    const doc = threeLayerDoc();
    const detached = applyCommand(doc, { type: "set-layer-detached", layerId: "l1", detached: true });
    expect(detached.layers[1]!.detached).toBe(true);
    expect(detached.layers[0]!.detached).toBeUndefined();

    const restored = applyCommand(detached, { type: "set-layer-detached", layerId: "l1", detached: false });
    expect(restored.layers[1]!.detached).toBeUndefined();
    expect("detached" in restored.layers[1]!).toBe(false);

    expect(applyCommand(doc, { type: "set-layer-detached", layerId: "l1", detached: false })).toBe(doc);
    expect(applyCommand(detached, { type: "set-layer-detached", layerId: "l1", detached: true })).toBe(detached);
  });
});

describe("invalid commands return the same document", () => {
  const doc = baseDoc();
  const nested = nestedDoc();
  const invalid: LayoutCommand[] = [
    { type: "insert-pane", pane: pane(""), parentId: "p1" },
    { type: "insert-pane", pane: pane("a"), parentId: "p1" },
    { type: "insert-pane", pane: pane("x"), parentId: "nope" },
    { type: "insert-pane", pane: pane("x"), parentId: "a" },
    { type: "remove-pane", paneId: "zzz" },
    { type: "move-pane", paneId: "zzz", parentId: "p1" },
    { type: "move-pane", paneId: "a", parentId: "a" },
    { type: "move-pane", paneId: "a", parentId: "nope" },
    { type: "focus-pane", paneId: "zzz" },
    { type: "resize-node", nodeId: "zzz", size: 100 },
    { type: "resize-node", nodeId: "root", size: 100 },
    { type: "resize-node", nodeId: "p1", size: Number.NaN },
    { type: "set-node-size", nodeId: "root", size: 300 },
    { type: "set-node-size", nodeId: "zzz", size: 300 },
    { type: "set-node-size", nodeId: "a", size: Number.NaN },
    { type: "set-pipe-traits", pipeId: "zzz", patches: [{ trait: "flow", value: "tabs" }] },
    { type: "set-pipe-traits", pipeId: "zzz", patches: [{ trait: "label", value: "x" }] },
    { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: 7 as unknown as string }] },
    { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "color", value: {} as unknown as string }] },
    { type: "insert-pipe", pipe: { kind: "pipe", id: "p1", flowAxis: "x", children: [] }, parentId: "root" },
    { type: "insert-pipe", pipe: { kind: "pipe", id: "", flowAxis: "x", children: [] }, parentId: "root" },
    { type: "insert-pipe", pipe: { kind: "pipe", id: "np", flowAxis: "x", children: [] }, parentId: "a" },
    { type: "insert-pipe", pipe: { kind: "pipe", id: "np", flowAxis: "x", children: [] }, parentId: "zzz" },
    {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["x", "y"] },
      parentId: "root",
      panes: [pane("x")],
    },
    {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["x"] },
      parentId: "root",
      panes: [pane("x"), pane("x")],
    },
    {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["x", "x"] },
      parentId: "root",
      panes: [pane("x")],
    },
    {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["x", "x"] },
      parentId: "root",
      panes: [pane("x"), pane("y")],
    },
    {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["x"] },
      parentId: "root",
      panes: [pane("x"), pane("y")],
    },
    {
      type: "insert-pipe",
      pipe: { kind: "pipe", id: "np", flowAxis: "x", children: ["np"] },
      parentId: "root",
      panes: [pane("np")],
    },
    { type: "remove-pipe", pipeId: "root" },
    { type: "remove-pipe", pipeId: "zzz" },
    { type: "move-pipe", pipeId: "root", parentId: "p1" },
    { type: "move-pipe", pipeId: "p1", parentId: "a" },
    { type: "move-pipe", pipeId: "zzz", parentId: "root" },
    { type: "insert-layer", layer: { id: "L", rootId: "r", activePaneId: null }, nodes: { r: { kind: "pipe", id: "r", flowAxis: "x", children: [] } } },
    { type: "insert-layer", layer: { id: "o", rootId: "a", activePaneId: null }, nodes: {} },
    { type: "insert-layer", layer: { id: "o", rootId: "o-root", activePaneId: "a" }, nodes: { "o-root": { kind: "pipe", id: "o-root", flowAxis: "x", children: [] }, op: pane("op") } },
    { type: "insert-layer", layer: { id: "o", rootId: "o-root", activePaneId: null }, nodes: { "o-root": { kind: "pipe", id: "o-root", flowAxis: "x", children: [] }, a: pane("a") } },
    { type: "remove-layer", layerId: "zzz" },
    { type: "remove-layer", layerId: "L" },
    { type: "move-layer", layerId: "zzz", index: 0 },
    { type: "move-layer", layerId: "L", index: Number.NaN },
    { type: "focus-layer", layerId: "zzz" },
    { type: "set-layer-visible", layerId: "zzz", visible: false },
    { type: "set-layer-visible", layerId: "L", visible: "yes" as unknown as boolean },
    { type: "set-layer-visible", layerId: "L", visible: false },
    { type: "set-layer-detached", layerId: "zzz", detached: true },
    { type: "set-layer-detached", layerId: "L", detached: "yes" as unknown as boolean },
  ];

  test.each(invalid.map((command) => [command.type, command] as const))("%s", (_type, command) => {
    expect(validateCommand(doc, command)).not.toBeNull();
    expect(applyCommand(doc, command)).toBe(doc);
  });

  test("moving a pipe into its own subtree is rejected", () => {
    expect(validateCommand(nested, { type: "move-pipe", pipeId: "outer", parentId: "inner" })).not.toBeNull();
    expect(applyCommand(nested, { type: "move-pipe", pipeId: "outer", parentId: "inner" })).toBe(nested);
  });

  test("validating a good command returns null", () => {
    expect(validateCommand(doc, { type: "insert-pane", pane: pane("x"), parentId: "p1" })).toBeNull();
    expect(validateCommand(doc, { type: "focus-pane", paneId: "b" })).toBeNull();
    expect(validateCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "A" }, { trait: "color", value: null }] })).toBeNull();
    const extra = applyCommand(doc, {
      type: "insert-layer",
      layer: { id: "aux", rootId: "aux-root", activePaneId: null },
      nodes: { "aux-root": { kind: "pipe", id: "aux-root", flowAxis: "x", children: [] } },
    });
    expect(validateCommand(extra, { type: "set-layer-detached", layerId: "aux", detached: true })).toBeNull();
    expect(
      validateCommand(doc, { type: "set-layer-detached", layerId: "L", detached: true }),
    ).toContain("no interactive live layer");
  });
});

describe("applyCommands", () => {
  test("collects applied and rejected commands", () => {
    const doc = baseDoc();
    const commands: LayoutCommand[] = [
      { type: "focus-pane", paneId: "b" },
      { type: "remove-pane", paneId: "zzz" },
      { type: "insert-pane", pane: pane("x"), parentId: "p1", index: 0 },
      { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] },
    ];
    const result = applyCommands(doc, commands);

    expect(result.applied).toEqual([commands[0]!, commands[2]!, commands[3]!]);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.command).toEqual(commands[1]!);
    expect(result.rejected[0]!.reason).toContain("remove-pane");
    expect((result.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect((result.doc.nodes.p1 as Pipe).flow).toBe("tabs");
    expect(result.doc.layers[0]!.activePaneId).toBe("b");
  });

  test("valid no-op commands are neither applied nor rejected", () => {
    const doc = applyCommand(baseDoc(), { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] });
    const result = applyCommands(doc, [{ type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] }]);
    expect(result.applied).toEqual([]);
    expect(result.rejected).toEqual([]);
    expect(result.doc).toBe(doc);
  });

  test("passes bounds through to every command", () => {
    const doc = baseDoc();
    const result = applyCommands(doc, [{ type: "resize-node", nodeId: "p1", size: 1 }], { minPipeSize: 500 });
    expect((result.doc.nodes.p1 as Pipe).size).toBe(500);
    expect(result.applied).toHaveLength(1);
  });

  test("accepts any iterable", () => {
    const doc = baseDoc();
    const result = applyCommands(doc, new Set<LayoutCommand>([{ type: "focus-pane", paneId: "b" }]));
    expect(result.applied).toHaveLength(1);
  });
});

describe("command bounds edge cases", () => {
  test("custom bounds are resolved once per command", () => {
    const doc = baseDoc();
    const bounds: Partial<CommandBounds> = { minPipeSize: 300, maxPipeSize: 350 };
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 1 }, bounds).nodes.p1 as Pipe).size).toBe(300);
    expect((applyCommand(doc, { type: "resize-node", nodeId: "p1", size: 999 }, bounds).nodes.p1 as Pipe).size).toBe(350);
  });
});

describe("wrap-pane", () => {
  const newPipe = (id: string): Pipe => ({ kind: "pipe", id, flowAxis: "y", children: [] });

  test("wraps a pane into a new sibling pipe and keeps the source", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "wrap-pane",
      paneId: "a",
      pipe: newPipe("w1"),
      parentId: "root",
      index: 1,
    });
    expect(next.nodes.p1).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "w1", "p2", "g1"]);
    expect(next.nodes.w1).toEqual({
      kind: "pipe",
      id: "w1",
      flowAxis: "y",
      children: ["a"],
      label: "Group 3",
    });
    expect(next.layers[0]!.activePaneId).toBe("a");
  });

  test("wraps the last pane and prunes the emptied source pipe", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "wrap-pane",
      paneId: "c",
      pipe: { ...newPipe("w2"), label: "Fresh" },
      parentId: "root",
      index: 1,
    });
    expect(next.nodes.p2).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["p1", "w2", "g1"]);
    expect((next.nodes.w2 as Pipe).children).toEqual(["c"]);
    expect((next.nodes.w2 as Pipe).label).toBe("Fresh");
  });

  test("can wrap a pane inside its own source pipe", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "wrap-pane",
      paneId: "a",
      pipe: newPipe("inner"),
      parentId: "p1",
      index: 0,
    });
    expect((next.nodes.p1 as Pipe).children).toEqual(["inner", "b"]);
    expect((next.nodes.inner as Pipe).children).toEqual(["a"]);
  });

  test("rejects invalid wrap-pane commands without touching the doc", () => {
    const doc = baseDoc();
    expect(
      applyCommand(doc, { type: "wrap-pane", paneId: "zzz", pipe: newPipe("w"), parentId: "root" }),
    ).toBe(doc);
    expect(
      applyCommand(doc, { type: "wrap-pane", paneId: "a", pipe: newPipe("p1"), parentId: "root" }),
    ).toBe(doc);
    expect(
      validateCommand(doc, { type: "wrap-pane", paneId: "a", pipe: newPipe("w"), parentId: "a" }),
    ).toBe("wrap-pane: parent must be a pipe");
    expect(
      validateCommand(doc, {
        type: "wrap-pane",
        paneId: "a",
        pipe: { ...newPipe("w"), flowAxis: "z" as unknown as "x" },
        parentId: "root",
      }),
    ).toBe('wrap-pane: pipe.flowAxis must be "x" | "y"');
  });
});

describe("group-panes", () => {
  const newPipe = (id: string): Pipe => ({ kind: "pipe", id, flowAxis: "y", children: [] });

  test("combines panes from different parents into a new pipe and prunes empty sources", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "group-panes",
      paneIds: ["a", "c"],
      pipe: newPipe("grp"),
      parentId: "root",
      index: 0,
    });
    expect(next.nodes.p1).toBeUndefined();
    expect(next.nodes.p2).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["grp", "b", "g1"]);
    expect(next.nodes.grp).toEqual({
      kind: "pipe",
      id: "grp",
      flowAxis: "y",
      children: ["a", "c"],
      label: "Group 3",
    });
    expect(next.layers[0]!.activePaneId).toBe(doc.layers[0]!.activePaneId);
  });

  test("combines two direct root panes at the calculated slot", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "a" },
              { kind: "pipe", id: "side", flowAxis: "y", children: [{ kind: "pane", id: "s" }] },
              { kind: "pane", id: "b" },
            ],
          },
        },
      ],
    });
    const next = applyCommand(doc, {
      type: "group-panes",
      paneIds: ["a", "b"],
      pipe: { ...newPipe("stack"), label: "Stack" },
      parentId: "root",
      index: 0,
    });
    expect((next.nodes.root as Pipe).children).toEqual(["stack", "side"]);
    expect((next.nodes.stack as Pipe).children).toEqual(["a", "b"]);
    expect((next.nodes.stack as Pipe).label).toBe("Stack");
  });

  test("rejects invalid group-panes commands", () => {
    const doc = baseDoc();
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["a"],
        pipe: newPipe("g"),
        parentId: "root",
      }),
    ).toBe("group-panes: paneIds must contain at least two panes");
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["a", "a"],
        pipe: newPipe("g"),
        parentId: "root",
      }),
    ).toBe("group-panes: duplicate pane a");
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["a", "zzz"],
        pipe: newPipe("g"),
        parentId: "root",
      }),
    ).toContain("group-panes: unknown or detached pane zzz");
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["a", "b"],
        pipe: newPipe("p1"),
        parentId: "root",
      }),
    ).toBe("group-panes: node p1 already exists");
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["a", "b"],
        pipe: { ...newPipe("g"), flowAxis: "z" as unknown as "x" },
        parentId: "root",
      }),
    ).toBe('group-panes: pipe.flowAxis must be "x" | "y"');
  });
});

describe("resize-nodes", () => {
  test("applies multiple sizes in one command, clamps, and is a no-op when unchanged", () => {
    const doc = baseDoc();
    const cmd: LayoutCommand = {
      type: "resize-nodes",
      sizes: [
        { nodeId: "p1", size: 400 },
        { nodeId: "a", size: 150 },
      ],
    };
    expect(validateCommand(doc, cmd)).toBeNull();
    const next = applyCommand(doc, cmd);
    expect((next.nodes.p1 as Pipe).size).toBe(400);
    expect((next.nodes.a as Pane).size).toBe(150);
    expect(next).not.toBe(doc);
    expect(applyCommand(next, cmd)).toBe(next);
    const clamped = applyCommand(doc, {
      type: "resize-nodes",
      sizes: [
        { nodeId: "p1", size: 5000 },
        { nodeId: "a", size: 1 },
      ],
    });
    expect((clamped.nodes.p1 as Pipe).size).toBe(2400);
    expect((clamped.nodes.a as Pane).size).toBeGreaterThanOrEqual(50);
    expect(
      validateCommand(doc, {
        type: "resize-nodes",
        sizes: [
          { nodeId: "p1", size: 400 },
          { nodeId: "p1", size: 420 },
        ],
      }),
    ).toContain("duplicate");
    expect(validateCommand(doc, { type: "resize-nodes", sizes: [{ nodeId: "root", size: 300 }] })).toContain(
      "not sized",
    );
  });
});

describe("resize-pair", () => {
  test("resizes two sibling nodes atomically and clamps both", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "resize-pair",
      firstId: "a",
      firstSize: 300,
      secondId: "b",
      secondSize: 400,
    });
    expect((next.nodes.a as Pane).size).toBe(300);
    expect((next.nodes.b as Pane).size).toBe(400);
    expect((doc.nodes.a as Pane).size).toBeUndefined();

    const clamped = applyCommand(doc, {
      type: "resize-pair",
      firstId: "a",
      firstSize: 1,
      secondId: "b",
      secondSize: 99999,
    });
    expect((clamped.nodes.a as Pane).size).toBe(96);
    expect((clamped.nodes.b as Pane).size).toBe(2400);

    expect(
      applyCommand(next, {
        type: "resize-pair",
        firstId: "a",
        firstSize: 300,
        secondId: "b",
        secondSize: 400,
      }),
    ).toBe(next);
  });

  test("rejects invalid pairs", () => {
    const doc = baseDoc();
    expect(
      validateCommand(doc, { type: "resize-pair", firstId: "zzz", firstSize: 1, secondId: "b", secondSize: 2 }),
    ).toBe("resize-pair: unknown node zzz");
    expect(
      validateCommand(doc, { type: "resize-pair", firstId: "a", firstSize: 1, secondId: "a", secondSize: 2 }),
    ).toBe("resize-pair: nodes must be distinct");
    expect(
      validateCommand(doc, { type: "resize-pair", firstId: "a", firstSize: 1, secondId: "c", secondSize: 2 }),
    ).toBe("resize-pair: nodes must share a parent pipe");
    expect(
      validateCommand(doc, { type: "resize-pair", firstId: "root", firstSize: 1, secondId: "b", secondSize: 2 }),
    ).toBe("resize-pair: root is not sized by a parent pipe");
    expect(
      validateCommand(doc, { type: "resize-pair", firstId: "a", firstSize: Number.NaN, secondId: "b", secondSize: 2 }),
    ).toBe("resize-pair: firstSize must be finite");
  });
});

describe("detached layer focus invariant", () => {
  test("set-layer-detached moves activeLayerId to a live layer; focus-pane keeps live active layer", () => {
    const base = createLayout({
      layers: [
        { id: "L1", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ kind: "pane", id: "a" }] }, activePaneId: "a" },
        { id: "L2", root: { kind: "pipe", id: "r2", flowAxis: "x", children: [{ kind: "pane", id: "b" }] }, activePaneId: "b" },
      ],
      activeLayerId: "L2",
    });
    const detached = applyCommand(base, {
      type: "set-layer-detached",
      layerId: "L2",
      detached: true,
    });
    expect(detached.layers.find((layer) => layer.id === "L2")?.detached).toBe(true);
    expect(detached.activeLayerId).toBe("L1");
    // Focusing a pane in the detached layer updates that layer's focus but
    // does not steal the document's active live layer.
    const focused = applyCommand(detached, {
      type: "focus-pane",
      paneId: "b",
    });
    expect(focused.activeLayerId).toBe("L1");
    expect(focused.layers.find((layer) => layer.id === "L2")?.activePaneId).toBe("b");
    // focus-layer to a detached layer is a no-op.
    expect(applyCommand(focused, { type: "focus-layer", layerId: "L2" })).toBe(focused);
  });
});

describe("insert-layer and pipe template hardening", () => {
  test("insert-layer rejects a pipe id as activePaneId and insert-pipe drops invalid gap", () => {
    const doc = baseDoc();
    const nodes = {
      np: { kind: "pipe" as const, id: "np", flowAxis: "x" as const, label: "Nested", children: ["nn"] },
      nn: { kind: "pipe" as const, id: "nn", flowAxis: "y" as const, label: "Inner", children: ["npa"] },
      npa: { kind: "pane" as const, id: "npa", title: "Pane" },
    };
    expect(
      validateCommand(doc, {
        type: "insert-layer",
        layer: { id: "L2", rootId: "np", activePaneId: "nn" },
        nodes,
      }),
    ).toBe("insert-layer: activePaneId must belong to the new layer");
    expect(
      validateCommand(doc, {
        type: "insert-layer",
        layer: { id: "L2", rootId: "np", activePaneId: "npa" },
        nodes,
      }),
    ).toBeNull();

    const inserted = applyCommand(doc, {
      type: "insert-pipe",
      pipe: {
        kind: "pipe",
        id: "with-bad-gap",
        flowAxis: "y",
        label: "Bad gap",
        gap: -7,
        children: ["npane"],
      },
      parentId: "root",
      panes: [{ kind: "pane", id: "npane" }],
    });
    expect((inserted.nodes["with-bad-gap"] as Pipe).gap).toBeUndefined();
  });
});

describe("set-resize-mode", () => {
  test("sets the active root pipe resizeMode trait; push resets to omitted default", () => {
    const doc = baseDoc();
    expect(applyCommand(doc, { type: "set-resize-mode", mode: "push" })).toBe(doc);
    const resized = applyCommand(doc, { type: "set-resize-mode", mode: "split" });
    expect((resized.nodes.root as Pipe).resizeMode).toBe("split");
    expect(applyCommand(resized, { type: "set-resize-mode", mode: "split" })).toBe(resized);
    const back = applyCommand(resized, { type: "set-resize-mode", mode: "push" });
    expect((back.nodes.root as Pipe).resizeMode).toBeUndefined();
    expect(applyCommand(back, { type: "set-resize-mode", mode: "push" })).toBe(back);
    const nested = applyCommand(doc, {
      type: "set-resize-mode",
      mode: "split",
      pipeId: "p1",
    });
    expect((nested.nodes.p1 as Pipe).resizeMode).toBe("split");
    expect(applyCommand(nested, {
      type: "set-resize-mode",
      mode: "push",
      pipeId: "p1",
    })).not.toHaveProperty("resizeMode");
    expect(
      validateCommand(doc, {
        type: "set-resize-mode",
        mode: "bogus" as unknown as "push",
      }),
    ).toBe('set-resize-mode: mode must be "push" | "split"');
    for (const legacy of ["extend", "resize"]) {
      expect(
        validateCommand(doc, {
          type: "set-resize-mode",
          mode: legacy as unknown as "push",
        }),
      ).toBe('set-resize-mode: mode must be "push" | "split"');
    }
  });
});

describe("title double-click and new pane type commands", () => {
  test("set-title-double-click updates active root pipe trait and rejects invalid modes", () => {
    const doc = baseDoc();
    expect(applyCommand(doc, { type: "set-title-double-click", mode: "niri" })).toBe(doc);
    const web = applyCommand(doc, { type: "set-title-double-click", mode: "web" });
    expect((web.nodes.root as Pipe).titleDoubleClick).toBe("web");
    expect(applyCommand(web, { type: "set-title-double-click", mode: "web" })).toBe(web);
    const screen = applyCommand(web, { type: "set-title-double-click", mode: "screen" });
    expect((screen.nodes.root as Pipe).titleDoubleClick).toBe("screen");
    const niri = applyCommand(screen, { type: "set-title-double-click", mode: "niri" });
    expect((niri.nodes.root as Pipe).titleDoubleClick).toBeUndefined();
    expect(
      validateCommand(doc, {
        type: "set-title-double-click",
        mode: "bogus" as unknown as "niri",
      }),
    ).toBe('set-title-double-click: mode must be "niri" | "web" | "screen"');
  });

  test("set-pipe-new-pane-type is inherited with null reset and validates values", () => {
    const doc = baseDoc();
    expect(
      applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "newPaneType", value: "shell" }] }),
    ).toBe(doc);
    const graph = applyCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "newPaneType", value: "graph" }] });
    expect((graph.nodes.p1 as Pipe).newPaneType).toBe("graph");
    expect(resolvePipeTraits(graph, "p1").newPaneType).toBe("graph");
    expect(
      applyCommand(graph, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "newPaneType", value: "graph" }] }),
    ).toBe(graph);
    const reset = applyCommand(graph, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "newPaneType", value: null }] });
    expect((reset.nodes.p1 as Pipe).newPaneType).toBeNull();
    expect(resolvePipeTraits(reset, "p1").newPaneType).toBe("shell");
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "zzz", patches: [{ trait: "newPaneType", value: "graph" }] }),
    ).toBe("set-pipe-traits: unknown pipe zzz");
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "newPaneType", value: "" }] }),
    ).toBe("set-pipe-traits: newPaneType must be a non-empty string or null");
  });
});

describe("group-panes collapsing a singleton target pipe", () => {
  test("replaces an emptied non-root target parent instead of nesting a new pipe", () => {
    const doc = baseDoc();
    const next = applyCommand(doc, {
      type: "group-panes",
      paneIds: ["c", "a"],
      pipe: { kind: "pipe", id: "split", flowAxis: "x", children: [] },
      parentId: "p2",
      index: 0,
    });
    expect(next.nodes.p2).toBeUndefined();
    expect(next.nodes.p1).toBeUndefined();
    expect(next.nodes.split).toBeTruthy();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "split", "g1"]);
    expect((next.nodes.split as Pipe).children).toEqual(["c", "a"]);
  });
});

describe("cross-axis size commands and serialization", () => {
  test("resize-nodes sets flow + cross extents in one undoable command; cross-axis moves clear stale tokens", () => {
    const base = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "a" },
            {
              kind: "pipe",
              id: "side",
              flowAxis: "y",
              children: [{ kind: "pane", id: "b" }],
            },
          ],
        },
      }],
    });
    const resized = applyCommand(base, {
      type: "resize-nodes",
      sizes: [{ nodeId: "a", size: 420, crossSize: 240 }],
    });
    expect(resized.nodes.a).toMatchObject({ size: 420, crossSize: 240 });
    expect(serialize(resized)).toContain('"crossSize":240');
    expect(validate(resized).ok).toBe(true);
    const repaired = repair(JSON.parse(serialize(resized)));
    expect(repaired.nodes.a).toMatchObject({ size: 420, crossSize: 240 });
    expect(
      validateCommand(base, {
        type: "resize-nodes",
        sizes: [{ nodeId: "a", crossSize: Number.NaN }],
      }),
    ).toBe("resize-nodes: crossSize must be finite");
    expect(
      validateCommand(base, {
        type: "resize-nodes",
        sizes: [{ nodeId: "a", size: Number.NaN }],
      }),
    ).toBe("resize-nodes: size must be finite");
    expect(
      validate(base).ok &&
        validate({
          version: "0.1.0",
          layers: [{ id: "L", rootId: "r", activePaneId: null }],
          nodes: { r: { kind: "pipe", id: "r", flowAxis: "x", label: "niri", children: [] } },
          activeLayerId: "L",
        }).ok,
    ).toBe(true);

    // Moving a pane across axes clears both stale flow/cross numeric tokens.
    const crossMoved = applyCommand(resized, {
      type: "move-pane",
      paneId: "a",
      parentId: "side",
      index: 1,
    });
    const movedPane = crossMoved.nodes.a as Pane;
    expect(movedPane.size).toBeUndefined();
    expect(movedPane.crossSize).toBeUndefined();
  });
  test("move-pane/move-pipe keepSourcePipe preserves singleton source pipes for exact dock-back", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                children: [
                  { kind: "pane", id: "a" },
                  { kind: "pane", id: "b" },
                ],
              },
              {
                kind: "pipe",
                id: "sink",
                flowAxis: "y",
                children: [{ kind: "pane", id: "c" }],
              },
            ],
          },
        },
      ],
    });
    // Default move auto-ungroups the source pipe once it becomes a singleton.
    const normal = applyCommand(doc, {
      type: "move-pane",
      paneId: "a",
      parentId: "root",
      index: 0,
    });
    expect(normal.nodes.group).toBeUndefined();
    expect((normal.nodes.root as Pipe).children).toEqual(["a", "b", "sink"]);

    // keepSourcePipe preserves the original container so moving the pane back
    // restores the exact group/index without lossy re-wrap.
    const kept = applyCommand(doc, {
      type: "move-pane",
      paneId: "a",
      parentId: "root",
      index: 0,
      keepSourcePipe: true,
    });
    expect((kept.nodes.group as Pipe).children).toEqual(["b"]);
    expect((kept.nodes.root as Pipe).children).toEqual(["a", "group", "sink"]);
    const restored = applyCommand(kept, {
      type: "move-pane",
      paneId: "a",
      parentId: "group",
      index: 0,
      keepSourcePipe: true,
    });
    expect((restored.nodes.group as Pipe).children).toEqual(["a", "b"]);
    expect((restored.nodes.root as Pipe).children).toEqual(["group", "sink"]);

    const nested = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "outer",
                flowAxis: "y",
                children: [
                  {
                    kind: "pipe",
                    id: "group",
                    flowAxis: "y",
                    children: [
                      { kind: "pane", id: "a" },
                      { kind: "pane", id: "b" },
                    ],
                  },
                  { kind: "pipe", id: "sink", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
                ],
              },
            ],
          },
        },
      ],
    });
    const pipeNormal = applyCommand(nested, {
      type: "move-pipe",
      pipeId: "group",
      parentId: "root",
      index: 0,
    });
    expect(pipeNormal.nodes.outer).toBeUndefined();
    expect((pipeNormal.nodes.root as Pipe).children).toEqual(["group", "sink"]);
    const pipeKept = applyCommand(nested, {
      type: "move-pipe",
      pipeId: "group",
      parentId: "root",
      index: 0,
      keepSourcePipe: true,
    });
    expect((pipeKept.nodes.root as Pipe).children).toEqual(["group", "outer"]);
    expect((pipeKept.nodes.outer as Pipe).children).toEqual(["sink"]);
    expect(
      validateCommand(doc, {
        type: "move-pane",
        paneId: "a",
        parentId: "root",
        keepSourcePipe: "yes" as unknown as boolean,
      }),
    ).toBe("move-pane: keepSourcePipe must be boolean");
    expect(
      validateCommand(doc, {
        type: "move-pipe",
        pipeId: "group",
        parentId: "root",
        keepSourcePipe: 1 as unknown as boolean,
      }),
    ).toBe("move-pipe: keepSourcePipe must be boolean");
  });

});


describe("layer window commands", () => {
  test("set-layer-window validates, sets/resizes/clears, no-ops and is undoable", () => {
    const doc = threeLayerDoc();
    expect(
      validateCommand(doc, { type: "set-layer-window", layerId: "missing", window: null }),
    ).toContain("unknown layer");
    const invalidWindows: unknown[] = [
      { width: 0, height: 100 },
      { width: 100, height: -1 },
      { width: Number.NaN, height: 100 },
      { width: 100, height: 100, extra: true },
      { width: 100, height: 100, state: "normal" },
      { width: 100 },
      "bad",
    ];
    for (const bad of invalidWindows) {
      const command: LayoutCommand = {
        type: "set-layer-window",
        layerId: "l0",
        window: bad as LayerWindow,
      };
      expect(validateCommand(doc, command)).toContain("window must be a plain object");
      expect(applyCommand(doc, command)).toBe(doc);
    }

    const inputWindow = { width: 400, height: 300 };
    const set = applyCommand(doc, {
      type: "set-layer-window",
      layerId: "l0",
      window: inputWindow,
    });
    expect(set.layers[0]!.window).toEqual({ width: 400, height: 300 });
    expect(set.layers[0]!.window).not.toBe(inputWindow);
    expect(set.activeLayerId).toBe("l2");
    expect(validate(set).ok).toBe(true);
    expect(
      applyCommand(set, {
        type: "set-layer-window",
        layerId: "l0",
        window: { width: 400, height: 300 },
      }),
    ).toBe(set);

    const max = applyCommand(set, {
      type: "set-layer-window",
      layerId: "l0",
      window: { width: 500, height: 310, state: "maximized" },
    });
    expect(max.layers[0]!.window).toEqual({
      width: 500,
      height: 310,
      state: "maximized",
    });
    expect(max.activeLayerId).toBe("l2");
    expect(
      applyCommand(max, {
        type: "set-layer-window",
        layerId: "l0",
        window: { width: 500, height: 310, state: "maximized" },
      }),
    ).toBe(max);

    const minimized = applyCommand(max, {
      type: "set-layer-window",
      layerId: "l0",
      window: { width: 500, height: 310, state: "minimized" },
    });
    expect(minimized.layers[0]!.window).toEqual({
      width: 500,
      height: 310,
      state: "minimized",
    });
    expect(minimized.activeLayerId).toBe("l2");
    expect(validate(minimized).ok).toBe(true);

    const cleared = applyCommand(minimized, {
      type: "set-layer-window",
      layerId: "l0",
      window: null,
    });
    expect("window" in cleared.layers[0]!).toBe(false);
    expect(cleared.activeLayerId).toBe("l2");
    expect(
      applyCommand(cleared, { type: "set-layer-window", layerId: "l0", window: null }),
    ).toBe(cleared);

    // Moving the layer world keeps the window frame size/state intact.
    const moved = applyCommand(max, {
      type: "set-layer-world",
      layerId: "l0",
      world: { x: 11, y: -22 },
    });
    expect(moved.layers[0]!.window).toEqual(max.layers[0]!.window);
    expect(moved.layers[0]!.world).toEqual({ x: 11, y: -22 });

    expect(describeCommand({ type: "set-layer-window", layerId: "l0", window: null })).toBe(
      "set-layer-window l0 default",
    );
    expect(
      describeCommand({
        type: "set-layer-window",
        layerId: "l0",
        window: { width: 400, height: 300 },
      }),
    ).toBe("set-layer-window l0 400x300");
    expect(
      describeCommand({
        type: "set-layer-window",
        layerId: "l0",
        window: { width: 400, height: 300, state: "minimized" },
      }),
    ).toBe("set-layer-window l0 400x300 minimized");

    const history = createHistory(doc);
    expect(
      history.apply({
        type: "set-layer-window",
        layerId: "l1",
        window: { width: 420, height: 320 },
      }),
    ).toBe(true);
    expect(history.doc.layers[1]!.window).toEqual({ width: 420, height: 320 });
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[1]!.window).toEqual({ width: 420, height: 320 });
  });

  test("set-layer-window-state transitions, no-ops, active fallback and last-live protection", () => {
    const doc = threeLayerDoc();
    expect(
      validateCommand(doc, { type: "set-layer-window-state", layerId: "missing", state: "normal" }),
    ).toContain("unknown layer");
    expect(
      validateCommand(doc, { type: "set-layer-window-state", layerId: "l0", state: "minimized" }),
    ).toContain("no window");
    expect(
      validateCommand(doc, {
        type: "set-layer-window-state",
        layerId: "l0",
        state: "collapsed" as unknown as "normal",
      }),
    ).toContain('state must be "normal" | "minimized" | "maximized"');

    const withWindow = applyCommand(doc, {
      type: "set-layer-window",
      layerId: "l0",
      window: { width: 400, height: 300 },
    });
    expect(
      applyCommand(withWindow, {
        type: "set-layer-window-state",
        layerId: "l0",
        state: "normal",
      }),
    ).toBe(withWindow);

    const maximized = applyCommand(withWindow, {
      type: "set-layer-window-state",
      layerId: "l0",
      state: "maximized",
    });
    expect(maximized.layers[0]!.window).toEqual({
      width: 400,
      height: 300,
      state: "maximized",
    });
    expect(maximized.activeLayerId).toBe("l2");
    expect(
      applyCommand(maximized, {
        type: "set-layer-window-state",
        layerId: "l0",
        state: "maximized",
      }),
    ).toBe(maximized);

    const normal = applyCommand(maximized, {
      type: "set-layer-window-state",
      layerId: "l0",
      state: "normal",
    });
    expect(normal.layers[0]!.window).toEqual({ width: 400, height: 300 });
    expect("state" in normal.layers[0]!.window!).toBe(false);
    expect(
      applyCommand(normal, {
        type: "set-layer-window-state",
        layerId: "l0",
        state: "normal",
      }),
    ).toBe(normal);

    // Minimizing the active layer falls back to the topmost remaining interactive live layer.
    const activeWindow = applyCommand(doc, {
      type: "set-layer-window",
      layerId: "l2",
      window: { width: 300, height: 200 },
    });
    const minimized = applyCommand(activeWindow, {
      type: "set-layer-window-state",
      layerId: "l2",
      state: "minimized",
    });
    expect(minimized.layers[2]!.window).toEqual({
      width: 300,
      height: 200,
      state: "minimized",
    });
    expect(minimized.activeLayerId).toBe("l1");
    expect(validate(minimized).ok).toBe(true);

    const maxAgain = applyCommand(minimized, {
      type: "set-layer-window-state",
      layerId: "l2",
      state: "maximized",
    });
    expect(maxAgain.layers[2]!.window).toEqual({
      width: 300,
      height: 200,
      state: "maximized",
    });
    // Restoring/maximizing does not steal active focus.
    expect(maxAgain.activeLayerId).toBe("l1");

    // The last interactive live layer cannot be minimized into hiding.
    const single = singlePaneDoc;
    const singleWindow = applyCommand(single, {
      type: "set-layer-window",
      layerId: "L",
      window: { width: 400, height: 300 },
    });
    expect(
      validateCommand(single, {
        type: "set-layer-window",
        layerId: "L",
        window: { width: 400, height: 300, state: "minimized" },
      }),
    ).toContain("no interactive live layer");
    expect(
      applyCommand(single, {
        type: "set-layer-window",
        layerId: "L",
        window: { width: 400, height: 300, state: "minimized" },
      }),
    ).toBe(single);
    expect(
      validateCommand(singleWindow, {
        type: "set-layer-window-state",
        layerId: "L",
        state: "minimized",
      }),
    ).toContain("no interactive live layer");
    expect(
      applyCommand(singleWindow, {
        type: "set-layer-window-state",
        layerId: "L",
        state: "minimized",
      }),
    ).toBe(singleWindow);

    expect(
      describeCommand({
        type: "set-layer-window-state",
        layerId: "l0",
        state: "minimized",
      }),
    ).toBe("set-layer-window-state l0 minimized");

    const history = createHistory(singleWindow);
    expect(
      history.apply({
        type: "set-layer-window-state",
        layerId: "L",
        state: "maximized",
      }),
    ).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(singleWindow);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[0]!.window!.state).toBe("maximized");
  });

  test("insert-layer validates/sanitizes window and minimized window layers do not steal active", () => {
    const doc = baseDoc();
    expect(
      validateCommand(doc, {
        type: "insert-layer",
        layer: {
          id: "win",
          rootId: "win-root",
          activePaneId: null,
          window: { width: 0, height: 10 } as unknown as LayerWindow,
        },
        nodes: {
          "win-root": { kind: "pipe", id: "win-root", flowAxis: "x", children: [] },
        },
      }),
    ).toContain("window must be a plain object");

    const minimized = applyCommand(doc, {
      type: "insert-layer",
      layer: {
        id: "min-win",
        rootId: "min-root",
        activePaneId: null,
        window: { width: 320, height: 240, state: "minimized" },
      },
      nodes: {
        "min-root": { kind: "pipe", id: "min-root", flowAxis: "x", children: ["mp"] },
        mp: pane("mp"),
      },
    });
    expect(minimized.layers[1]!.window).toEqual({
      width: 320,
      height: 240,
      state: "minimized",
    });
    expect(minimized.activeLayerId).toBe("L");
    expect(validate(minimized).ok).toBe(true);

    const normal = applyCommand(minimized, {
      type: "insert-layer",
      layer: {
        id: "normal-win",
        rootId: "normal-root",
        activePaneId: null,
        window: { width: 500, height: 300 },
      },
      nodes: {
        "normal-root": { kind: "pipe", id: "normal-root", flowAxis: "x", children: ["np"] },
        np: pane("np"),
      },
    });
    expect(normal.layers[2]!.window).toEqual({ width: 500, height: 300 });
    expect(normal.activeLayerId).toBe("normal-win");
    expect(validate(normal).ok).toBe(true);
  });
});
