import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  collectSubtreeIds,
  collectSubtreePaneIds,
  createLayout,
  findNodePosition,
  findNodePositionInNodes,
  layoutIndex,
  firstPaneInNodes,
  getNode,
  getPipe,
  isAncestor,
  layerNodeIds,
  layerOfNode,
  layerPaneIds,
  parentOf,
  parentOfNodes,
  parentPipeOf,
} from "@niri-layout/core";

function sample() {
  return createLayout({
    activeLayerId: "L1",
    layers: [
      {
        id: "L1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "a" },
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              children: [
                { kind: "pane", id: "b", title: "B" },
                {
                  kind: "pipe",
                  id: "nested",
                  flowAxis: "x",
                  children: [
                    { kind: "pane", id: "c" },
                    { kind: "pane", id: "d" },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        id: "L2",
        root: { kind: "pipe", id: "root2", flowAxis: "y", children: [{ kind: "pane", id: "e" }] },
      },
    ],
  });
}

describe("tree index + shared mutable helpers", () => {
  test("immutable queries agree across repeated calls and new doc references", () => {
    const doc = sample();
    expect(findNodePosition(doc, "nested")).toEqual({ parentId: "col", index: 1 });
    expect(parentOf(doc, "d")).toBe("nested");
    expect(parentPipeOf(doc, "c")?.id).toBe("nested");
    expect(layerOfNode(doc, "e")?.id).toBe("L2");
    expect(layerNodeIds(doc, "L1")).toEqual(["root", "a", "col", "b", "nested", "c", "d"]);
    expect(layerPaneIds(doc, "L1")).toEqual(["a", "b", "c", "d"]);
    expect(isAncestor(doc, "root", "d")).toBe(true);
    expect(isAncestor(doc, "nested", "b")).toBe(false);
    expect(isAncestor(doc, "d", "d")).toBe(true);
    expect(isAncestor(doc, "a", "b")).toBe(false);
    expect(firstPaneInNodes(doc.nodes, "col")).toBe("b");

    const next = applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "nested", index: 1 });
    expect(next).not.toBe(doc);
    expect(findNodePosition(next, "a")).toEqual({ parentId: "nested", index: 1 });
    expect(findNodePosition(doc, "a")).toEqual({ parentId: "root", index: 0 });
    expect(layerPaneIds(next, "L1")).toEqual(["b", "c", "a", "d"]);
  });

  test("mutable helpers work on copied nodes maps (reducer fast path)", () => {
    const doc = sample();
    const nodes = { ...doc.nodes };
    expect(findNodePositionInNodes(nodes, "c")).toEqual({ parentId: "nested", index: 0 });
    expect(parentOfNodes(nodes, "root")).toBeNull();
    expect(parentOfNodes(nodes, "nested")).toBe("col");
    expect(collectSubtreeIds(nodes, "col")).toEqual(["col", "b", "nested", "c", "d"]);
    expect(collectSubtreePaneIds(nodes, "col")).toEqual(["b", "c", "d"]);
    expect(firstPaneInNodes(nodes, "nested")).toBe("c");
    expect(getNode(doc, "c")?.kind).toBe("pane");
    expect(getPipe(doc, "col")?.flowAxis).toBe("y");
  });

  test("public layoutIndex returns the cached read-only index", () => {
    const doc = sample();
    const first = layoutIndex(doc);
    expect(layoutIndex(doc)).toBe(first);
    expect(first.positions.get("c")).toEqual({ parentId: "nested", index: 0 });
    expect(first.layerNodes.get("L1")).toEqual(["root", "a", "col", "b", "nested", "c", "d"]);
    expect(first.firstPane.get("nested")).toBe("c");
  });
});
