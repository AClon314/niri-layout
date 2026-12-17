import { describe, expect, test } from "bun:test";
import {
  activeLayerGeometry,
  computeGeometry,
  createLayout,
  deserialize,
  emptyLayout,
  layerPaneBoxes,
  nextPaneId,
  scrollPlanForPane,
  serialize,
  type LayoutDoc,
  type LayoutOptions,
  type Pipe,
} from "../src/index.ts";

const OPTIONS: Partial<LayoutOptions> = {
  viewportWidth: 800,
  viewportHeight: 600,
  gap: 10,
  padding: 10,
  headerSize: 20,
  minPaneHeight: 50,
  minPaneWidth: 100,
  defaultPaneExtent: 120,
};

describe("createLayout details", () => {
  test("repairs an unknown activePaneId and preserves pipe group metadata", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{
            kind: "pipe",
            id: "g",
            flowAxis: "y",
            label: "Editors",
            color: "teal",
            children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }],
          }],
        },
        activePaneId: "outside",
      }],
    });
    expect(doc.layers[0]!.activePaneId).toBe("a");
    const group = doc.nodes.g as Pipe;
    expect(group.label).toBe("Editors");
    expect(group.color).toBe("teal");
    expect(group.children).toEqual(["a", "b"]);
  });

  test("copies the layer style instead of aliasing the input", () => {
    const style: Record<string, string> = { opacity: "0.5" };
    const doc = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] }, style }],
    });
    style.opacity = "0.1";
    expect(doc.layers[0]!.style).toEqual({ opacity: "0.5" });
  });

  test("emptyLayout gives every call a fresh root id", () => {
    const first = emptyLayout();
    const second = emptyLayout();
    expect(first.layers[0]!.rootId).not.toBe(second.layers[0]!.rootId);
  });
});

describe("multi-layer geometry", () => {
  function layeredDoc(): LayoutDoc {
    return createLayout({
      activeLayerId: "bottom",
      layers: [
        {
          id: "bottom",
          root: {
            kind: "pipe",
            id: "b-root",
            flowAxis: "x",
            children: [{ kind: "pipe", id: "b-col", flowAxis: "y", children: [{ kind: "pane", id: "b1" }] }],
          },
        },
        {
          id: "top",
          root: {
            kind: "pipe",
            id: "t-root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "t1" }, { kind: "pane", id: "t2" }],
          },
        },
      ],
    });
  }

  test("computes every layer and indexes them", () => {
    const doc = layeredDoc();
    const geometry = computeGeometry(doc, OPTIONS);
    expect(geometry.layers.map((layer) => layer.layerId)).toEqual(["bottom", "top"]);
    expect(geometry.layerById.get("top")!.root.id).toBe("t-root");
    expect(geometry.byId.get("t2")?.layerId).toBe("top");
    expect(layerPaneBoxes(geometry, "bottom").map((box) => box.id)).toEqual(["b1"]);
    expect(layerPaneBoxes(geometry, "top").map((box) => box.id)).toEqual(["t1", "t2"]);
    // Every layer's root uses the same viewport.
    expect(geometry.layerById.get("bottom")!.root.width).toBe(780);
    expect(geometry.layerById.get("top")!.root.width).toBe(780);
    expect(activeLayerGeometry(doc, geometry)?.layerId).toBe("bottom");
    expect(activeLayerGeometry({ ...doc, activeLayerId: "ghost" }, geometry)?.layerId).toBe("top");
  });

  test("each layer has its own scroll range", () => {
    const doc = layeredDoc();
    const geometry = computeGeometry(doc, OPTIONS);
    const top = geometry.layerById.get("top")!;
    expect(top.overflowX).toBe(false);
    expect(top.overflowY).toBe(false);
    expect(top.contentHeight).toBe(580);
    const bottom = geometry.layerById.get("bottom")!;
    expect(bottom.contentWidth).toBe(780);
  });
});

describe("vertical scroll plans", () => {
  test("orders steps outer → inner with top offsets", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "y",
          maxLength: "none",
          children: [
            { kind: "pipe", id: "col", flowAxis: "x", size: 200, children: [{ kind: "pane", id: "a", size: "fit" }, { kind: "pane", id: "b", size: "fit" }, { kind: "pane", id: "c", size: "fit" }] },
          ],
        },
      }],
    });
    const geometry = computeGeometry(
      doc,
      { ...OPTIONS, viewportWidth: 260, viewportHeight: 400 },
      { panes: { a: { width: 300 }, b: { width: 300 }, c: { width: 300 } } },
    );
    // root is a y pipe: only `top` moves; inner col scrolls horizontally.
    expect(scrollPlanForPane(geometry, "b", "start")).toEqual([
      { pipeId: "root", left: 0, top: 0 },
      { pipeId: "col", left: 300, top: 0 },
    ]);
    // Default align is "nearest": reveal the trailing edge of b.
    expect(scrollPlanForPane(geometry, "b")).toEqual([
      { pipeId: "root", left: 0, top: 0 },
      { pipeId: "col", left: 370, top: 0 },
    ]);
    expect(scrollPlanForPane(geometry, "b", "center")).toEqual([
      { pipeId: "root", left: 0, top: 0 },
      { pipeId: "col", left: 340, top: 0 },
    ]);
  });
});

describe("misc helpers", () => {
  test("nextPaneId with step 0", () => {
    const doc = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] } }],
    });
    expect(nextPaneId(doc, "a", 0)).toBe("a");
  });

  test("deserialize accepts the deterministic serialization of an empty layout", () => {
    const empty = emptyLayout();
    const result = deserialize(serialize(empty));
    expect(result.errors).toEqual([]);
    expect(serialize(result.doc)).toBe(serialize(empty));
  });

  test("pipe flow and metadata are preserved through serialize/repair", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          flow: "tabs",
          children: [{
            kind: "pipe",
            id: "col",
            flowAxis: "y",
            flow: "tabs",
            size: "fill",
            label: "Group",
            color: "blue",
            children: [{ kind: "pane", id: "a" }],
          }],
        },
      }],
    });
    const round = deserialize(serialize(doc)).doc;
    expect((round.nodes.root as Pipe).flow).toBe("tabs");
    expect((round.nodes.col as Pipe).flow).toBe("tabs");
    expect((round.nodes.col as Pipe).size).toBe("fill");
    expect((round.nodes.col as Pipe).label).toBe("Group");
    expect((round.nodes.col as Pipe).color).toBe("blue");
  });
});
