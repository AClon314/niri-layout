import { describe, expect, test } from "bun:test";
import {
  computeGeometry,
  createLayout,
  createLayoutView,
  createViewState,
  updateViewState,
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
            { kind: "pane", id: "a", title: "Alpha" },
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              children: [
                { kind: "pane", id: "b", title: "Beta" },
                { kind: "pane", id: "c", title: "Gamma" },
              ],
            },
          ],
        },
      },
      {
        id: "L2",
        detached: true,
        root: { kind: "pipe", id: "root2", flowAxis: "y", children: [{ kind: "pane", id: "d" }] },
      },
    ],
  });
}

describe("createLayoutView / ViewState", () => {
  test("flat preorder list carries identity, ordering, titles and runtime state", () => {
    const doc = sample();
    const state = createViewState({
      expandedPipeId: "col",
      settingsPipeId: "root",
      settingsActiveTab: { root: "fields" },
      singleTabsCollapsed: ["col"],
      fillNodeId: "a",
      scrollOffsets: { root: { left: 12, top: 0 } },
    });
    const view = createLayoutView(doc, { state });
    expect(view.nodes.map((node) => node.id)).toEqual([
      "root",
      "a",
      "col",
      "b",
      "c",
      "root2",
      "d",
    ]);
    expect(view.byId.get("col")).toMatchObject({
      parentId: "root",
      depth: 1,
      index: 1,
      kind: "pipe",
      flowAxis: "y",
      collapsed: true,
      expanded: true,
    });
    expect(view.byId.get("a")).toMatchObject({ title: "Alpha", kind: "pane", fillTarget: true });
    expect(view.byId.get("root")).toMatchObject({
      root: true,
      settingsOpen: true,
      settingsTab: "fields",
      scroll: { left: 12, top: 0 },
    });
    expect(view.activeLayerId).toBe("L1");
    expect(view.activePaneId).toBe("a");
    expect(view.layers.find((layer) => layer.id === "L2")).toMatchObject({
      detached: true,
      visible: true,
      active: false,
    });
    expect(view.nodesByLayer.get("L1")?.map((node) => node.id)).toEqual([
      "root",
      "a",
      "col",
      "b",
      "c",
    ]);
  });

  test("optional geometry attaches boxes; updateViewState is immutable", () => {
    const doc = sample();
    const geometry = computeGeometry(doc);
    const rootBox = geometry.byId.get("root")!;
    expect("children" in rootBox).toBe(false);
    expect(rootBox.childIds).toEqual(["a", "col"]);
    expect(geometry.layerById.get("L1")!.boxes.map((box) => box.id)).toEqual([
      "root",
      "a",
      "col",
      "b",
      "c",
    ]);
    const view = createLayoutView(doc, { geometry });
    expect(view.byId.get("root")?.box).toBe(rootBox);
    const before = createViewState({ scrollOffsets: { root: { left: 4, top: 0 } } });
    const after = updateViewState(before, { expandedPipeId: "col" });
    expect(after).not.toBe(before);
    expect(after.expandedPipeId).toBe("col");
    expect(before.expandedPipeId).toBeNull();
    expect(after.scrollOffsets).toEqual(before.scrollOffsets);
  });
});
