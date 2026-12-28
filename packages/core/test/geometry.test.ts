import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LAYOUT_OPTIONS,
  activeLayerGeometry,
  computeGeometry,
  defaultLayoutOptions,
  dropIndexInPipe,
  intrinsicExtent,
  layerAbove,
  layerBelow,
  layerPaneBoxes,
  nodeExtent,
  pipeHasStrip,
  pipeSizeOf,
  scrollPlanForNode,
  slotOffsetInPipe,
  type LayerGeometry,
  type LayoutDoc,
  type LayoutOptions,
  type NodeBox,
  type Pipe,
} from "../src/index.ts";
import { createLayout } from "../src/doc.ts";

const OPTIONS: Partial<LayoutOptions> = {
  viewportWidth: 1000,
  viewportHeight: 700,
  gap: 10,
  padding: 10,
  headerSize: 20,
  minPaneHeight: 50,
  minPaneWidth: 100,
  defaultPaneExtent: 160,
  minPipeSize: 120,
  maxPipeSize: 2400,
};

function fitDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [{
          kind: "pipe",
          id: "col",
          flowAxis: "y",
          defaultLength: "fit",
          size: 300,
          children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }],
        }],
      },
    }],
  });
}

function fillDoc(fixedFirst = false): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [{
          kind: "pipe",
          id: "col",
          flowAxis: "y",
          size: 300,
          children: [
            fixedFirst ? { kind: "pane", id: "a", size: 200 } : { kind: "pane", id: "a", size: "fill" },
            { kind: "pane", id: "b", size: "fill" },
            { kind: "pane", id: "c", size: "fill" },
          ],
        }],
      },
    }],
  });
}

function fixedDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pane", id: "a", size: 300 },
          { kind: "pipe", id: "q", flowAxis: "y", defaultLength: "fit", size: 20, minSize: 150, children: [{ kind: "pane", id: "x" }] },
          // Fixed panes are clamped with the pane minimum even on the x axis.
          { kind: "pane", id: "c", size: 10 },
        ],
      },
    }],
  });
}

function overflowDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "y",
        defaultLength: "fit",
        children: Array.from({ length: 8 }, (_, index) => ({ kind: "pane" as const, id: `p${index}` })),
      },
    }],
  });
}

function groupDoc(): LayoutDoc {
  return createLayout({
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
          defaultLength: "fit",
          size: 320,
          label: "Editors",
          color: "teal",
          children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }],
        }],
      },
    }],
  });
}

function nestedDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [{
          kind: "pipe",
          id: "col",
          flowAxis: "y",
          defaultLength: "fit",
          size: 400,
          children: [{
            kind: "pipe",
            id: "row",
            flowAxis: "x",
            children: [{ kind: "pane", id: "pa" }, { kind: "pane", id: "pb" }],
          }],
        }],
      },
    }],
  });
}

function scrollDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pipe", id: "p1", flowAxis: "y", defaultLength: "fit", size: 200, children: [{ kind: "pane", id: "y1" }] },
          { kind: "pipe", id: "p2", flowAxis: "y", defaultLength: "fit", size: 200, children: [{ kind: "pane", id: "x1" }, { kind: "pane", id: "x2" }, { kind: "pane", id: "x3" }] },
          { kind: "pipe", id: "p3", flowAxis: "y", defaultLength: "fit", size: 200, children: [{ kind: "pane", id: "z1" }] },
        ],
      },
    }],
  });
}

const SCROLL_OPTIONS: Partial<LayoutOptions> = { ...OPTIONS, viewportWidth: 300, viewportHeight: 300 };
const SCROLL_MEASURE = {
  panes: {
    x1: { height: 200 },
    x2: { height: 200 },
    x3: { height: 200 },
    y1: { height: 50 },
    z1: { height: 50 },
  },
};

function layerOf(doc: LayoutDoc, options: Partial<LayoutOptions>, measurement = {}): LayerGeometry {
  return computeGeometry(doc, options, measurement).layers[0]!;
}

describe("options", () => {
  test("defaults and overrides", () => {
    expect(defaultLayoutOptions()).toEqual(DEFAULT_LAYOUT_OPTIONS);
    expect(defaultLayoutOptions({ gap: 0, padding: 4 }).gap).toBe(0);
    expect(defaultLayoutOptions({ gap: 0, padding: 4 }).padding).toBe(4);
    expect(defaultLayoutOptions({ gap: 0 }).headerSize).toBe(DEFAULT_LAYOUT_OPTIONS.headerSize);

    const geometry = computeGeometry(fitDoc(), { padding: 0 });
    expect(geometry.options.padding).toBe(0);
    expect(geometry.options.viewportWidth).toBe(DEFAULT_LAYOUT_OPTIONS.viewportWidth);
  });
});

describe("root and pipe boxes", () => {
  test("root pipe box is the viewport minus padding; a horizontal root has a strip", () => {
    const geometry = computeGeometry(fitDoc(), OPTIONS);
    const root = geometry.layers[0]!.root;
    expect(root).toMatchObject({
      x: 10,
      y: 10,
      width: 980,
      height: 680,
      sizeMode: "root",
      flowAxis: "x",
      stripHeight: 20,
    });
    expect(root.contentWidth).toBe(980);
    expect(root.contentHeight).toBe(660);
    expect(root.overflowX).toBe(false);
    expect(root.overflowY).toBe(false);
    expect(geometry.layerById.get("L")!.root).toBe(root);
    expect(geometry.byId.get("root")).toBe(root);
  });

  test("horizontal root pipe always shows its strip, even with children and a label", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "Window",
          color: "grey",
          children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }],
        },
      }],
    });
    const geometry = computeGeometry(doc, OPTIONS);
    const root = geometry.layers[0]!.root;
    expect(root.stripHeight).toBe(20);
    expect(root.contentHeight).toBe(660);
    expect(root.label).toBe("Window");
    expect(root.color).toBe("grey");
    expect(geometry.byId.get("a")!.y).toBe(10);
    expect(geometry.byId.get("a")!.height).toBe(660);
  });

  test("never goes negative for a tiny viewport", () => {
    const geometry = computeGeometry(fitDoc(), { ...OPTIONS, viewportWidth: 10, viewportHeight: 4 });
    expect(geometry.layers[0]!.root.width).toBe(0);
    expect(geometry.layers[0]!.root.height).toBe(0);
  });

  test("children are laid out along the flow axis with gaps, inside the strip-reduced box", () => {
    const layer = layerOf(fitDoc(), OPTIONS, { panes: { a: { height: 80 }, b: { height: 100 } } });
    const col = layer.boxes.find((box) => box.id === "col")!;
    const a = layer.boxes.find((box) => box.id === "a")!;
    const b = layer.boxes.find((box) => box.id === "b")!;

    // Horizontal root strip reduces children height to 660; col's own strip
    // reduces its content height to 640.
    expect(col).toMatchObject({
      x: 10,
      y: 10,
      width: 300,
      height: 660,
      sizeMode: "fixed",
      flowAxis: "y",
      stripHeight: 20,
    });
    expect(col.contentWidth).toBe(300);
    expect(col.contentHeight).toBe(640);
    expect(col.overflowY).toBe(false);

    // fit pane height = measured content + headerSize
    expect(a).toMatchObject({ x: 10, y: 10, width: 300, height: 100, sizeMode: "fit", autoSize: true });
    expect(a.body).toEqual({ x: 10, y: 10, width: 300, height: 80 });
    expect(a.contentHeight).toBe(80);
    expect(b).toMatchObject({ x: 10, y: 120, width: 300, height: 120, sizeMode: "fit" });
    expect(b.body).toEqual({ x: 10, y: 120, width: 300, height: 100 });
  });

  test("missing measurements fall back to defaultPaneExtent", () => {
    const layer = layerOf(fitDoc(), OPTIONS);
    const a = layer.boxes.find((box) => box.id === "a")!;
    // 160 content + 20 header.
    expect(a.height).toBe(180);
    expect(a.body?.height).toBe(160);
  });

  test("minPaneHeight wins over a tiny measurement", () => {
    const layer = layerOf(fitDoc(), OPTIONS, { panes: { a: { height: 10 }, b: { height: 10 } } });
    expect(layer.boxes.find((box) => box.id === "a")!.height).toBe(50);
  });

  test("layer geometry aggregates boxes and the root scroll range", () => {
    const geometry = computeGeometry(fitDoc(), OPTIONS, { panes: { a: { height: 80 }, b: { height: 100 } } });
    const layer = geometry.layers[0]!;
    expect(layer.layerId).toBe("L");
    expect(layer.boxes.map((box) => box.id)).toEqual(["root", "col", "a", "b"]);
    expect(layer.pipes.map((box) => box.id)).toEqual(["root", "col"]);
    expect(layer.panes.map((box) => box.id)).toEqual(["a", "b"]);
    expect(layer.contentWidth).toBe(980);
    expect(layer.contentHeight).toBe(660);
    expect(layer.overflowX).toBe(false);
    expect(layer.overflowY).toBe(false);
    expect(layerPaneBoxes(geometry, "L").map((box) => box.id)).toEqual(["a", "b"]);
    expect(layerPaneBoxes(geometry, "missing")).toEqual([]);
    expect(activeLayerGeometry(fitDoc(), geometry)?.layerId).toBe("L");
  });

  test("layers with a non-pipe root are skipped", () => {
    const doc: LayoutDoc = {
      version: "0.1.0",
      layers: [{ id: "broken", rootId: "a", activePaneId: null }],
      nodes: { a: { kind: "pane", id: "a" } },
      activeLayerId: "broken",
    };
    const geometry = computeGeometry(doc, OPTIONS);
    expect(geometry.layers).toEqual([]);
    expect(geometry.byId.size).toBe(0);
    expect(geometry.layerById.size).toBe(0);
  });
});

describe("pipe flow: tabs mode", () => {
  function tabsDoc(active: string | null = "b"): LayoutDoc {
    return createLayout({
      layers: [{
        id: "L",
        activePaneId: active,
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{
            kind: "pipe",
            id: "g",
            flowAxis: "y",
            size: "fill",
            flow: "tabs",
            label: "Tabs",
            children: [
              { kind: "pane", id: "a", title: "A" },
              { kind: "pane", id: "b", title: "B" },
              { kind: "pane", id: "c", title: "C" },
            ],
          }],
        },
      }],
    });
  }

  test("shows only the child containing the active pane at full inner size", () => {
    const doc = tabsDoc("b");
    const geometry = computeGeometry(doc, OPTIONS);
    const layer = geometry.layerById.get("L")!;
    const g = geometry.byId.get("g")!;
    // root strip 20 → g box height 660; g strip 20 → inner 640.
    expect(g.width).toBeCloseTo(980, 6);
    expect(g.height).toBeCloseTo(660, 6);
    expect(g.stripHeight).toBe(20);
    expect(g.contentWidth).toBeCloseTo(980, 6);
    expect(g.contentHeight).toBeCloseTo(640, 6);
    expect(g.overflowX).toBe(false);
    expect(g.overflowY).toBe(false);
    const gChildren = g.childIds.map((childId) => geometry.byId.get(childId)!);
    const visible = gChildren.filter((child) => !child.hidden);
    expect(visible.map((child) => child.id)).toEqual(["b"]);
    expect(visible[0]).toMatchObject({ x: 10, y: 10, width: 980, height: 640, sizeMode: "fill" });
    const hidden = gChildren.filter((child) => child.hidden);
    expect(hidden.map((child) => child.id)).toEqual(["a", "c"]);
    for (const child of hidden) {
      expect(child).toMatchObject({ width: 0, height: 0, contentWidth: 0, contentHeight: 0 });
    }
    // Hidden panes still exist in byId (mounted DOM) but are not navigable panes.
    expect(geometry.byId.get("a")).toBeDefined();
    expect(geometry.byId.get("c")).toBeDefined();
    expect(layer.panes.map((pane) => pane.id)).toEqual(["b"]);
    expect(layerPaneBoxes(geometry, "L").map((pane) => pane.id)).toEqual(["b"]);
  });

  test("switching the layer's active pane switches the visible tab", () => {
    const geoB = computeGeometry(tabsDoc("b"), OPTIONS);
    expect(geoB.byId.get("b")!.width).toBeCloseTo(980, 6);
    expect(geoB.byId.get("a")!.hidden).toBe(true);
    const geoA = computeGeometry(tabsDoc("a"), OPTIONS);
    expect(geoA.byId.get("a")!.hidden).toBeUndefined();
    expect(geoA.byId.get("a")!.height).toBeCloseTo(640, 6);
    expect(geoA.byId.get("b")!.hidden).toBe(true);
    expect(geoA.layerById.get("L")!.panes.map((pane) => pane.id)).toEqual(["a"]);
  });

  test("falls back to the first child when the active pane lives elsewhere; empty tabs show none", () => {
    const doc = tabsDoc("outside");
    doc.layers[0]!.activePaneId = null;
    const geometry = computeGeometry(doc, OPTIONS);
    expect(geometry.byId.get("a")!.hidden).toBeUndefined();
    expect(geometry.byId.get("b")!.hidden).toBe(true);
    expect(geometry.byId.get("a")!.height).toBeCloseTo(640, 6);

    const empty = createLayout({
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pipe", id: "g", flowAxis: "y", flow: "tabs", children: [] }] },
      }],
    });
    const emptyGeo = computeGeometry(empty, OPTIONS);
    const g = emptyGeo.byId.get("g")!;
    expect(g.childIds).toEqual([]);
    expect(g.stripHeight).toBe(0);
    expect(g.contentWidth).toBeCloseTo(485, 6); // default ~50% column
    expect(emptyGeo.layerById.get("L")!.panes).toEqual([]);
  });

  test("nested hidden subtrees are marked hidden recursively", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{
            kind: "pipe",
            id: "tabs",
            flowAxis: "y",
            flow: "tabs",
            size: "fill",
            children: [
              { kind: "pipe", id: "branch1", flowAxis: "x", children: [{ kind: "pane", id: "p1" }] },
              { kind: "pipe", id: "branch2", flowAxis: "x", children: [{ kind: "pane", id: "p2" }] },
            ],
          }],
        },
      }],
    });
    const geometry = computeGeometry(doc, OPTIONS);
    expect(geometry.byId.get("branch1")!.hidden).toBeUndefined();
    expect(geometry.byId.get("branch2")!.hidden).toBe(true);
    expect(geometry.byId.get("p2")!.hidden).toBe(true);
    expect(geometry.byId.get("p2")!.width).toBe(0);
    expect(geometry.layerById.get("L")!.panes.map((pane) => pane.id)).toEqual(["p1"]);
    expect(geometry.byId.get("branch2")!.childIds).toEqual(["p2"]);
  });

  test("intrinsic extent of a tabs pipe follows its active child", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        activePaneId: "b",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "y",
          children: [{
            kind: "pipe",
            id: "g",
            flowAxis: "y",
            flow: "tabs",
            size: "fit",
            children: [
              { kind: "pane", id: "a", minHeight: 100 },
              { kind: "pane", id: "b", minHeight: 300 },
            ],
          }],
        },
      }],
    });
    const geoB = computeGeometry(doc, OPTIONS);
    // active b: 300 + header 20 + strip 20.
    expect(geoB.byId.get("g")!.height).toBeCloseTo(340, 6);
    doc.layers[0]!.activePaneId = "a";
    const geoA = computeGeometry(doc, OPTIONS);
    expect(geoA.byId.get("g")!.height).toBeCloseTo(140, 6);
  });
});

describe("sizing modes", () => {
  test("size:fill splits the remaining length of a scroll pipe", () => {
    const layer = layerOf(fillDoc(), OPTIONS);
    // root strip 20 → col height 660; col strip 20 → inner 640;
    // 640 - 2 gaps = 620; 620 / 3.
    const expected = 620 / 3;
    const panes = layer.boxes.filter((box) => box.kind === "pane");
    expect(panes.map((box) => box.id)).toEqual(["a", "b", "c"]);
    expect(panes[0]!.y).toBe(10);
    expect(panes[1]!.y).toBeCloseTo(10 + expected + 10, 6);
    expect(panes[2]!.y).toBeCloseTo(10 + 2 * (expected + 10), 6);
    for (const pane of panes) expect(pane.height).toBeCloseTo(expected, 6);
    expect(layer.boxes.every((box) => box.kind !== "pane" || box.sizeMode === "fill")).toBe(true);
    expect(layer.boxes.every((box) => box.kind !== "pane" || box.autoSize === false)).toBe(true);
    expect(layer.boxes.find((box) => box.id === "col")!.contentHeight).toBe(640);
    expect(layer.boxes.find((box) => box.id === "col")!.overflowY).toBe(false);
  });

  test("fill keeps fixed siblings and shares the rest", () => {
    const layer = layerOf(fillDoc(true), OPTIONS);
    const panes = layer.boxes.filter((box) => box.kind === "pane");
    // 640 - 2 gaps - 200 fixed = 420; 420 / 2 = 210.
    expect(panes.map((box) => [box.id, box.y, box.height, box.sizeMode])).toEqual([
      ["a", 10, 200, "fixed"],
      ["b", 220, 210, "fill"],
      ["c", 440, 210, "fill"],
    ]);
  });

  test("size:fill never shrinks below minExtent, overflowing instead", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{
            kind: "pipe",
            id: "col",
            flowAxis: "y",
            fillMinLength: null,
            size: 100,
            children: [
              { kind: "pane", id: "a", minHeight: 300, size: "fill" },
              { kind: "pane", id: "b", minHeight: 300, size: "fill" },
              { kind: "pane", id: "c", minHeight: 300, size: "fill" },
              { kind: "pane", id: "d", minHeight: 300, size: "fill" },
            ],
          }],
        },
      }],
    });
    const layer = layerOf(doc, OPTIONS);
    const col = layer.boxes.find((box) => box.id === "col")!;
    // (660 - 3 gaps) / 4 = 157.5, so every pane falls back to 300 + header.
    expect(layer.boxes.filter((box) => box.kind === "pane").map((box) => box.height)).toEqual([320, 320, 320, 320]);
    expect(col.contentHeight).toBe(4 * 320 + 3 * 10);
    expect(col.overflowY).toBe(true);
  });

  test("numeric sizes are fixed and clamped by pipe bounds", () => {
    const layer = layerOf(fixedDoc(), OPTIONS);
    const [root, a, q, x, c] = layer.boxes;
    expect(root!.width).toBe(980);
    // fixed pane 300 stays, explicit pane 10 is respected (root minLength is null).
    expect(a).toMatchObject({ x: 10, width: 300, sizeMode: "fixed" });
    // pipe size 20 is raised to its own minSize 150.
    expect(q).toMatchObject({ x: 320, width: 150, sizeMode: "fixed", stripHeight: 0 });
    expect(x).toMatchObject({ x: 320, width: 150, height: 180, sizeMode: "fit" });
    expect(c).toMatchObject({ x: 480, width: 10, sizeMode: "fixed" });
  });

  test("content extent = children extents + gaps, overflow flags track it", () => {
    const layer = layerOf(overflowDoc(), OPTIONS, {
      panes: Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`p${index}`, { height: 80 }])),
    });
    const root = layer.root;
    // 8 * 100 + 7 * 10
    expect(root.contentHeight).toBe(870);
    expect(root.contentWidth).toBe(980);
    expect(root.overflowY).toBe(true);
    expect(root.overflowX).toBe(false);
    expect(layer.contentHeight).toBe(870);
    expect(layer.overflowY).toBe(true);
    expect(layer.overflowX).toBe(false);
    const panes = layer.panes;
    expect(panes[0]).toMatchObject({ x: 10, y: 10, width: 980, height: 100 });
    expect(panes[7]).toMatchObject({ y: 10 + 7 * 110, height: 100 });
  });
});

describe("pipe group strips", () => {
  test("pipeHasStrip: multi-child non-root pipes + every root pipe always show tabs", () => {
    const root = { kind: "pipe" as const, id: "r", flowAxis: "x" as const, children: ["a", "b"], label: "R" };
    expect(pipeHasStrip(root, true)).toBe(true);
    expect(pipeHasStrip({ ...root, children: ["a"] }, true)).toBe(true);
    expect(pipeHasStrip({ ...root, children: [] }, true)).toBe(true);
    // Vertical roots keep their strip too (0/1/many children).
    expect(pipeHasStrip({ ...root, flowAxis: "y" }, true)).toBe(true);
    expect(pipeHasStrip({ ...root, flowAxis: "y", children: ["a"] }, true)).toBe(true);
    expect(pipeHasStrip({ ...root, flowAxis: "y", children: [] }, true)).toBe(true);
    const single = { kind: "pipe" as const, id: "s", flowAxis: "y" as const, children: ["a"] };
    // A singleton pipe is a plain column: no tabs; label/colour do not force one.
    expect(pipeHasStrip(single, false)).toBe(false);
    expect(pipeHasStrip({ ...single, label: "G" }, false)).toBe(false);
    expect(pipeHasStrip({ ...single, color: "red" }, false)).toBe(false);
    expect(pipeHasStrip({ kind: "pipe", id: "two", flowAxis: "y", children: ["a", "b"] }, false)).toBe(true);
    expect(pipeHasStrip({ kind: "pipe", id: "empty", flowAxis: "y", children: [] }, false)).toBe(false);
  });

  test("a non-root pipe reserves a bottom strip and lays out all children", () => {
    const geometry = computeGeometry(groupDoc(), OPTIONS, { panes: { a: { height: 80 }, b: { height: 100 } } });
    const g = geometry.byId.get("g")!;
    const a = geometry.byId.get("a")!;
    const b = geometry.byId.get("b")!;

    expect(g).toMatchObject({
      kind: "pipe",
      x: 10,
      y: 10,
      width: 320,
      height: 660,
      stripHeight: 20,
      label: "Editors",
      color: "teal",
      flowAxis: "y",
    });
    expect(g.contentWidth).toBe(320);
    expect(g.contentHeight).toBe(640);

    expect(a).toMatchObject({ parentId: "g", x: 10, y: 10, width: 320, height: 100, sizeMode: "fit" });
    expect(b).toMatchObject({ parentId: "g", x: 10, y: 120, width: 320, height: 120, sizeMode: "fit" });
    expect(geometry.byId.has("a")).toBe(true);
    expect(geometry.byId.has("b")).toBe(true);
    expect(geometry.layers[0]!.panes.map((box) => box.id)).toEqual(["a", "b"]);
    expect(geometry.layers[0]!.pipes.map((box) => box.id)).toEqual(["root", "g"]);
  });

  test("horizontal pipe strips reduce child height and contentHeight", () => {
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
            flowAxis: "x",
            size: 320,
            label: "Row",
            children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }],
          }],
        },
      }],
    });
    const geometry = computeGeometry(doc, OPTIONS);
    const g = geometry.byId.get("g")!;
    const a = geometry.byId.get("a")!;
    const b = geometry.byId.get("b")!;
    expect(g.height).toBe(660);
    expect(g.stripHeight).toBe(20);
    // Unsized children in a horizontal flow default to ~50% of the inner width:
    // (320 − 10) / 2 = 155, so two plus the gap fill the row.
    expect(g.contentWidth).toBe(320);
    expect(g.contentHeight).toBe(640);
    expect(g.overflowX).toBe(false);
    expect(g.overflowY).toBe(false);
    // Unsized panes default to 100cqmin of this 320×640 inner box → 320 tall.
    expect(a).toMatchObject({ x: 10, y: 10, width: 155, height: 320 });
    expect(b).toMatchObject({ x: 175, y: 10, width: 155, height: 320 });
  });
});


  test("cross-axis size is independent: 100cqmin default, numeric, CSS and fill", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "dflt" },
            { kind: "pane", id: "num", crossSize: 220 },
            { kind: "pane", id: "pct", crossSize: "50%" },
            { kind: "pane", id: "fill", crossSize: "fill" },
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              size: 300,
              children: [{ kind: "pane", id: "inner" }],
            },
          ],
        },
      }],
    });
    const geometry = computeGeometry(doc, OPTIONS);
    const root = geometry.byId.get("root")!;
    const rootCross = root.inner.height; // 660
    // Landscape root: 100cqmin of the visible inner box = full height.
    expect(geometry.byId.get("dflt")!.height).toBe(rootCross);
    expect(geometry.byId.get("num")!.height).toBe(220);
    expect(geometry.byId.get("pct")!.height).toBe(rootCross * 0.5);
    expect(geometry.byId.get("fill")!.height).toBe(rootCross);
    // Vertical pipe keeps full-width cross-axis default for its panes.
    expect(geometry.byId.get("col")!.width).toBe(300);
    expect(geometry.byId.get("inner")!.width).toBe(300);
    // Cross-axis shrink leaves the box aligned at the top/start, not stretched.
    expect(geometry.byId.get("num")!.y).toBe(root.inner.y);
    expect(geometry.byId.get("num")!.y + geometry.byId.get("num")!.height).toBeLessThan(
      root.inner.y + rootCross,
    );

    // Narrow horizontal pipe: 100cqmin caps by width, not height.
    const narrow = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{
            kind: "pipe",
            id: "row",
            flowAxis: "x",
            size: 320,
            children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b", crossSize: 180 }],
          }],
        },
      }],
    });
    const narrowGeo = computeGeometry(narrow, OPTIONS);
    expect(narrowGeo.byId.get("a")!.height).toBe(320);
    expect(narrowGeo.byId.get("b")!.height).toBe(180);
    expect(narrowGeo.byId.get("row")!.contentHeight).toBe(640);
  });

describe("nested pipes", () => {
  test("an inner pipe fills the cross axis of its parent and accounts for its own strip", () => {
    const layer = layerOf(nestedDoc(), OPTIONS);
    const [root, col, row, pa, pb] = layer.boxes;
    expect(root!.width).toBe(980);
    // col has a single child (row) → plain column, no strip.
    expect(col).toMatchObject({ x: 10, width: 400, height: 660, stripHeight: 0 });
    // row has two children → its y intrinsic is pane intrinsic (160 + 20) + strip 20.
    expect(row).toMatchObject({ x: 10, y: 10, width: 400, height: 200, sizeMode: "fit", stripHeight: 20 });
    expect(row!.contentWidth).toBe(400);
    expect(row!.contentHeight).toBe(180);
    // Unsized panes in the horizontal row default to half its inner width:
    // (400 − 10) / 2 = 195.
    expect(pa).toMatchObject({ x: 10, y: 10, width: 195, height: 180 });
    expect(pb).toMatchObject({ x: 215, y: 10, width: 195, height: 180 });
  });

  test("intrinsicExtent resolves panes and includes the pipe strip on the y axis", () => {
    const options = defaultLayoutOptions(OPTIONS);
    const doc = fitDoc();
    expect(intrinsicExtent(doc, doc.nodes.a!, "y", options, { panes: { a: { height: 80 } } })).toBe(100);
    expect(intrinsicExtent(doc, doc.nodes.a!, "x", options, { panes: { a: { width: 140 } } })).toBe(140);
    // fitDoc.col flows y with two 180-tall panes and a strip: 180 + 10 + 180 + 20 = 390.
    expect(intrinsicExtent(doc, doc.nodes.col!, "y", options, {})).toBe(390);
    // Along x, col's flowAxis is y, so it takes the max child intrinsic (160).
    expect(intrinsicExtent(doc, doc.nodes.col!, "x", options, {})).toBe(160);
    const nested = nestedDoc();
    // row(x) has two children: 160 + gap 10 + 160 = 330.
    expect(intrinsicExtent(nested, nested.nodes.row!, "x", options, {})).toBe(330);
    expect(intrinsicExtent(nested, nested.nodes.col!, "x", options, {})).toBe(330);
    // Label/colour do not force a strip on a single-child pipe.
    const single = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "r",
          flowAxis: "x",
          children: [{ kind: "pipe", id: "g", flowAxis: "x", label: "G", children: [{ kind: "pane", id: "p" }] }],
        },
      }],
    });
    expect(intrinsicExtent(single, single.nodes.g!, "y", options, {})).toBe(180);
  });

  test("nodeExtent reports the extent along the parent's flow axis", () => {
    const geometry = computeGeometry(scrollDoc(), SCROLL_OPTIONS, SCROLL_MEASURE);
    expect(nodeExtent(geometry, "p2")).toBe(200);
    expect(nodeExtent(geometry, "x2")).toBe(220);
    expect(nodeExtent(geometry, "y1")).toBe(70);
    expect(nodeExtent(geometry, "root")).toBeNull();
    expect(nodeExtent(geometry, "missing")).toBeNull();
  });
});

describe("dropIndexInPipe", () => {
  const geometry = computeGeometry(scrollDoc(), SCROLL_OPTIONS, SCROLL_MEASURE);

  test("compares against child midpoints", () => {
    // children start at 0 / 230 / 460, each 220 long.
    expect(dropIndexInPipe(geometry, "p2", 0)).toBe(0);
    expect(dropIndexInPipe(geometry, "p2", 109)).toBe(0);
    expect(dropIndexInPipe(geometry, "p2", 110)).toBe(1);
    expect(dropIndexInPipe(geometry, "p2", 340)).toBe(2);
    expect(dropIndexInPipe(geometry, "p2", 339)).toBe(1);
    expect(dropIndexInPipe(geometry, "p2", 350)).toBe(2);
    expect(dropIndexInPipe(geometry, "p2", 1000)).toBe(3);
    expect(dropIndexInPipe(geometry, "p1", -50)).toBe(0);
  });

  test("excludeId removes the dragged child from the comparison", () => {
    expect(dropIndexInPipe(geometry, "p2", 230, "x2")).toBe(1);
    expect(dropIndexInPipe(geometry, "p2", 600, "x2")).toBe(2);
  });

  test("unknown or childless pipes return 0", () => {
    expect(dropIndexInPipe(geometry, "missing", 100)).toBe(0);
    const emptyDoc: LayoutDoc = {
      version: "0.1.0",
      layers: [{ id: "L", rootId: "root", activePaneId: null }],
      nodes: { root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } },
      activeLayerId: "L",
    };
    expect(dropIndexInPipe(computeGeometry(emptyDoc, OPTIONS), "root", 100)).toBe(0);
  });
});

describe("slotOffsetInPipe", () => {
  const geometry = computeGeometry(scrollDoc(), SCROLL_OPTIONS, SCROLL_MEASURE);

  test("returns the child offset inside the pipe track", () => {
    expect(slotOffsetInPipe(geometry, "p2", "x1")).toBe(0);
    expect(slotOffsetInPipe(geometry, "p2", "x2")).toBe(230);
    expect(slotOffsetInPipe(geometry, "root", "p2")).toBe(210);
  });

  test("returns null for unknown ids", () => {
    expect(slotOffsetInPipe(geometry, "missing", "x2")).toBeNull();
    expect(slotOffsetInPipe(geometry, "p2", "missing")).toBeNull();
  });
});

describe("scrollPlanForNode", () => {
  const geometry = computeGeometry(scrollDoc(), SCROLL_OPTIONS, SCROLL_MEASURE);

  test("start/nearest/center return outermost-first absolute offsets", () => {
    expect(scrollPlanForNode(geometry, "x2", "start")).toEqual([
      { pipeId: "root", left: 200, top: 0 },
      { pipeId: "p2", left: 0, top: 220 },
    ]);
    expect(scrollPlanForNode(geometry, "x2", "nearest")).toEqual([
      { pipeId: "root", left: 130, top: 0 },
      { pipeId: "p2", left: 0, top: 210 },
    ]);
    expect(scrollPlanForNode(geometry, "x2", "center")).toEqual([
      { pipeId: "root", left: 170, top: 0 },
      { pipeId: "p2", left: 0, top: 220 },
    ]);
  });

  test("clamps at 0 and at the maximum scroll (accounting for the strip)", () => {
    expect(scrollPlanForNode(geometry, "x1", "start")).toEqual([
      { pipeId: "root", left: 200, top: 0 },
      { pipeId: "p2", left: 0, top: 0 },
    ]);
    // root max scroll = 620 - 280 = 340.
    expect(scrollPlanForNode(geometry, "z1", "nearest")).toEqual([
      { pipeId: "root", left: 340, top: 0 },
      { pipeId: "p3", left: 0, top: 0 },
    ]);
    // root strip leaves p2 height 260, p2 strip leaves inner 240;
    // max scroll = 680 - 240 = 440.
    expect(scrollPlanForNode(geometry, "x3", "center")).toEqual([
      { pipeId: "root", left: 170, top: 0 },
      { pipeId: "p2", left: 0, top: 440 },
    ]);
  });

  test("nearest keeps already-visible targets in place", () => {
    expect(
      scrollPlanForNode(geometry, "x2", "nearest", {
        root: { left: 210, top: 0 },
        p2: { left: 0, top: 230 },
      }),
    ).toEqual([
      { pipeId: "root", left: 210, top: 0 },
      { pipeId: "p2", left: 0, top: 230 },
    ]);
  });

  test("returns an empty plan for unknown panes and root-adjacent nodes", () => {
    expect(scrollPlanForNode(geometry, "missing")).toEqual([]);
    expect(scrollPlanForNode(geometry, "root")).toEqual([]);
  });

  test("scrollPlanForNode centers a pipe branch target across ancestors", () => {
    expect(scrollPlanForNode(geometry, "p2", "center")).toEqual([
      { pipeId: "root", left: 170, top: 0 },
    ]);
    expect(scrollPlanForNode(geometry, "missing")).toEqual([]);
    expect(scrollPlanForNode(geometry, "root")).toEqual([]);
  });
});

describe("layer helpers", () => {
  test("layerAbove/layerBelow", () => {
    const doc = createLayout({
      layers: ["l0", "l1", "l2"].map((layerId, index) => ({
        id: layerId,
        root: { kind: "pipe" as const, id: `r${index}`, flowAxis: "x" as const, children: [] },
      })),
    });
    expect(layerBelow(doc, "l0")).toBeNull();
    expect(layerAbove(doc, "l0")).toBe("l1");
    expect(layerBelow(doc, "l2")).toBe("l1");
    expect(layerAbove(doc, "l2")).toBeNull();
    expect(layerAbove(doc, "missing")).toBeNull();
    expect(layerBelow(doc, "missing")).toBeNull();
  });

  test("pipeSizeOf", () => {
    const doc = fixedDoc();
    expect(pipeSizeOf(doc, "q")).toBe(20);
    expect(pipeSizeOf(doc, "root")).toBeUndefined();
    expect(pipeSizeOf(doc, "a")).toBeUndefined();
    expect(pipeSizeOf(doc, "missing")).toBeUndefined();
  });
});

describe("box invariants on a representative layout", () => {
  test("every box has finite coordinates and a body only where documented", () => {
    const geometry = computeGeometry(groupDoc(), OPTIONS, { panes: { a: { height: 80 }, b: { height: 100 } } });
    for (const box of geometry.layers[0]!.boxes) {
      for (const value of [box.x, box.y, box.width, box.height, box.contentWidth, box.contentHeight, box.extent]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(box.width).toBeGreaterThanOrEqual(0);
      expect(box.height).toBeGreaterThanOrEqual(0);
      if (box.kind === "pipe") {
        expect(box.body).toBeUndefined();
        expect(box.flowAxis).not.toBeNull();
        expect(box.stripHeight).toBeGreaterThanOrEqual(0);
      } else {
        expect(box.flowAxis).toBeNull();
        expect(box.body).toBeDefined();
        expect(box.stripHeight).toBe(0);
      }
    }
    const ids = geometry.layers[0]!.boxes.map((box) => box.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(geometry.byId.size).toBe(ids.length);
  });
});

describe("types", () => {
  test("NodeBox is structurally usable", () => {
    const box: NodeBox = computeGeometry(fitDoc(), OPTIONS).byId.get("a")!;
    expect(box.id).toBe("a");
    const g = computeGeometry(groupDoc(), OPTIONS).byId.get("g")! as NodeBox & { label?: string };
    expect(g.label).toBe("Editors");
    const pipe = groupDoc().nodes.g as Pipe;
    expect(pipe.label).toBe("Editors");
  });
});

describe("default horizontal column width", () => {
  test("unsized children in a horizontal flow default to ~50% and scroll on overflow", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pipe", id: "c1", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
            { kind: "pipe", id: "c2", flowAxis: "y", children: [{ kind: "pane", id: "b" }] },
            { kind: "pipe", id: "c3", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
          ],
        },
      }],
    });
    const geometry = computeGeometry(doc, {
      viewportWidth: 1000,
      viewportHeight: 600,
      padding: 10,
      gap: 10,
      headerSize: 20,
    });
    const root = geometry.layerById.get("L")!.root;
    const c1 = geometry.byId.get("c1")!;
    const c2 = geometry.byId.get("c2")!;
    const c3 = geometry.byId.get("c3")!;
    // (root inner width 980 − gap 10) / 2 = 485.
    expect(c1.width).toBe(485);
    expect(c2.width).toBe(485);
    expect(c3.width).toBe(485);
    expect(c1).toMatchObject({ x: 10, y: 10, height: 560, stripHeight: 0 });
    expect(c2.x).toBe(10 + 485 + 10);
    expect(c3.x).toBe(10 + 2 * (485 + 10));
    // Two columns + gap fill the viewport; the third overflows and scrolls.
    expect(root.contentWidth).toBe(3 * 485 + 2 * 10);
    expect(root.overflowX).toBe(true);
    // Vertical pipes now default to fill: the single child claims the column height.
    expect(geometry.byId.get("a")).toMatchObject({
      x: 10,
      y: 10,
      width: 485,
      height: 560,
      sizeMode: "fill",
    });
  });
});

describe("window layer geometry", () => {
  test("window root lays out at window size and forces a strip at every stripPosition", () => {
    const expected: Record<
      "bottom" | "top" | "left" | "right",
      {
        inner: { x: number; y: number; width: number; height: number };
        stripRect: { x: number; y: number; width: number; height: number };
        stripWidth: number;
        stripHeight: number;
      }
    > = {
      bottom: {
        inner: { x: 10, y: 10, width: 480, height: 360 },
        stripRect: { x: 10, y: 370, width: 480, height: 20 },
        stripWidth: 0,
        stripHeight: 20,
      },
      top: {
        inner: { x: 10, y: 30, width: 480, height: 360 },
        stripRect: { x: 10, y: 10, width: 480, height: 20 },
        stripWidth: 0,
        stripHeight: 20,
      },
      left: {
        inner: { x: 30, y: 10, width: 460, height: 380 },
        stripRect: { x: 10, y: 10, width: 20, height: 380 },
        stripWidth: 20,
        stripHeight: 0,
      },
      right: {
        inner: { x: 10, y: 10, width: 460, height: 380 },
        stripRect: { x: 470, y: 10, width: 20, height: 380 },
        stripWidth: 20,
        stripHeight: 0,
      },
    };
    for (const pos of ["bottom", "top", "left", "right"] as const) {
      const doc = createLayout({
        layers: [
          {
            id: "W",
            world: { x: 300, y: 200 },
            window: { width: 500, height: 400 },
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "y",
              stripPosition: pos,
              children: [{ kind: "pane", id: "a" }],
            },
          },
        ],
      });
      const geometry = computeGeometry(doc, OPTIONS);
      const layer = geometry.layerById.get("W")!;
      const root = layer.root;
      expect(layer.frame).toEqual({ x: 300, y: 200, width: 500, height: 400 });
      // Layer-local boxes still start at padding, not world coordinates.
      expect(root).toMatchObject({
        x: 10,
        y: 10,
        width: 480,
        height: 380,
        stripPosition: pos,
        stripWidth: expected[pos].stripWidth,
        stripHeight: expected[pos].stripHeight,
      });
      expect(root.stripRect).toEqual(expected[pos].stripRect);
      expect(root.inner).toEqual(expected[pos].inner);
      const pane = geometry.byId.get("a")!;
      expect(pane.x).toBe(expected[pos].inner.x);
      expect(pane.width).toBe(expected[pos].inner.width);
    }
  });

  test("vertical full-canvas root keeps its strip at every stripPosition (0/1 child)", () => {
    const expected: Record<
      "bottom" | "top" | "left" | "right",
      { inner: { x: number; y: number; width: number; height: number }; stripRect: { x: number; y: number; width: number; height: number } }
    > = {
      bottom: {
        inner: { x: 10, y: 10, width: 980, height: 660 },
        stripRect: { x: 10, y: 670, width: 980, height: 20 },
      },
      top: {
        inner: { x: 10, y: 30, width: 980, height: 660 },
        stripRect: { x: 10, y: 10, width: 980, height: 20 },
      },
      left: {
        inner: { x: 30, y: 10, width: 960, height: 680 },
        stripRect: { x: 10, y: 10, width: 20, height: 680 },
      },
      right: {
        inner: { x: 10, y: 10, width: 960, height: 680 },
        stripRect: { x: 970, y: 10, width: 20, height: 680 },
      },
    };
    for (const pos of ["bottom", "top", "left", "right"] as const) {
      for (const children of [[{ kind: "pane" as const, id: "a" }], []]) {
        const doc = createLayout({
          layers: [
            {
              id: "L",
              root: {
                kind: "pipe",
                id: "root",
                flowAxis: "y",
                stripPosition: pos,
                children,
              },
            },
          ],
        });
        const geometry = computeGeometry(doc, OPTIONS);
        const layer = geometry.layerById.get("L")!;
        expect(layer.frame).toEqual({ x: 0, y: 0, width: 1000, height: 700 });
        const root = layer.root;
        expect(root.stripPosition).toBe(pos);
        expect(root.stripRect).toEqual(expected[pos].stripRect);
        expect(root.inner).toEqual(expected[pos].inner);
        expect(root.stripHeight + root.stripWidth).toBe(20);
      }
    }
  });
});
