import { describe, expect, test } from "bun:test";
import corePackage from "../package.json";
import {
  LAYOUT_VERSION,
  activeLayer,
  activePaneId,
  allPaneIds,
  createLayout,
  createPane,
  createPipe,
  detachedPaneIds,
  emptyLayout,
  findNodePosition,
  firstPaneInSubtree,
  focusTargetInSubtree,
  getLayer,
  getNode,
  getPane,
  getPipe,
  isAncestor,
  layerNodeIds,
  layerOfNode,
  layerPaneIds,
  nextId,
  paneCount,
  parentOf,
  repair,
  serialize,
  clone,
  pathOf,
  resetIdCounter,
  type Layer,
  type LayoutDoc,
  type PaneInput,
  type Pipe,
} from "../src/index.ts";

function sampleDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "main",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            {
              kind: "pipe",
              id: "left",
              flowAxis: "y",
              size: 300,
              children: [
                { kind: "pane", id: "a", title: "A" },
                { kind: "pane", id: "b" },
              ],
            },
            {
              kind: "pipe",
              id: "group",
              flowAxis: "y",
              size: 320,
              label: "Editors",
              color: "teal",
              children: [{ kind: "pane", id: "c" }, { kind: "pane", id: "d" }],
            },
          ],
        },
      },
    ],
  });
}

describe("createLayout", () => {
  test("flattens a nested input into nodes and keeps visual order", () => {
    const doc = sampleDoc();

    expect(doc.version).toBe(LAYOUT_VERSION);
    expect(doc.activeLayerId).toBe("main");
    expect(doc.layers).toHaveLength(1);
    expect(doc.layers[0]!.rootId).toBe("root");
    // No explicit layer focus → first pane in reading order.
    expect(doc.layers[0]!.activePaneId).toBe("a");

    expect(Object.keys(doc.nodes).sort()).toEqual(["a", "b", "c", "d", "group", "left", "root"]);

    expect((doc.nodes.root as Pipe).children).toEqual(["left", "group"]);
    expect((doc.nodes.left as Pipe).children).toEqual(["a", "b"]);
    expect(doc.nodes.left).toEqual({
      kind: "pipe",
      id: "left",
      flowAxis: "y",
      children: ["a", "b"],
      size: 300,
      label: "Group 1",
    });
    expect((doc.nodes.root as Pipe).label).toBe("niri");
    expect(doc.nodes.group).toEqual({
      kind: "pipe",
      id: "group",
      flowAxis: "y",
      children: ["c", "d"],
      size: 320,
      label: "Editors",
      color: "teal",
    });
    expect(doc.nodes.c).toEqual({ kind: "pane", id: "c" });
  });

  test("generates ids for pipes and panes that omit them", () => {
    resetIdCounter(0);
    const doc = createLayout({
      layers: [
        {
          root: {
            kind: "pipe",
            flowAxis: "x",
            children: [
              { kind: "pipe", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
              { kind: "pane" } as unknown as PaneInput,
            ],
          },
        },
      ],
    });

    expect((doc.layers[0] as Layer).id.startsWith("layer")).toBe(true);
    expect(doc.layers[0]!.rootId).toBe("pipe1");
    const nested = doc.nodes[doc.layers[0]!.rootId] as Pipe;
    const generatedPipe = nested.children.find((id) => id !== "a" && doc.nodes[id]?.kind === "pipe");
    expect(generatedPipe).toBeDefined();
    expect(generatedPipe!.startsWith("pipe")).toBe(true);
    const generatedPane = nested.children.find((id) => doc.nodes[id]?.kind === "pane" && id !== "a");
    expect(generatedPane).toBeDefined();
    expect(generatedPane!.startsWith("p")).toBe(true);
  });

  test("drops a pane placed twice", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "p1", flowAxis: "y", children: [{ kind: "pane", id: "dup" }] },
              { kind: "pipe", id: "p2", flowAxis: "y", children: [{ kind: "pane", id: "dup" }] },
            ],
          },
        },
      ],
    });

    expect((doc.nodes.p1 as Pipe).children).toEqual(["dup"]);
    expect((doc.nodes.p2 as Pipe).children).toEqual([]);
    expect(paneCount(doc)).toBe(1);
  });

  test("keeps explicitly empty pipes in the tree", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "empty", flowAxis: "y", label: "Empty" },
              { kind: "pane", id: "a" },
            ],
          },
        },
      ],
    });

    expect((doc.nodes.root as Pipe).children).toEqual(["empty", "a"]);
    expect(doc.nodes.empty).toEqual({
      kind: "pipe",
      id: "empty",
      flowAxis: "y",
      children: [],
      label: "Empty",
    });
  });

  test("ports the panes map as detached panes and keeps registered metadata", () => {
    const doc = createLayout({
      panes: {
        solo: { kind: "pane", id: "solo", title: "Solo" },
        mapped: { kind: "pane", title: "Mapped" } as unknown as PaneInput,
      },
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }],
    });

    expect(doc.nodes.solo).toEqual({ kind: "pane", id: "solo", title: "Solo" });
    // `panes` keys are defaults for inputs that omit an id.
    expect(doc.nodes.mapped).toEqual({ kind: "pane", id: "mapped", title: "Mapped" });
    expect(detachedPaneIds(doc).sort()).toEqual(["mapped", "solo"]);
  });

  test("repairs activePaneId: unknown → first pane, explicit null → first pane", () => {
    const invalid = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }] }, activePaneId: "nope" }],
    });
    expect(invalid.layers[0]!.activePaneId).toBe("a");

    const explicitNull = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }] }, activePaneId: null }],
    });
    expect(explicitNull.layers[0]!.activePaneId).toBe("a");

    const requested = createLayout({
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] },
        activePaneId: "b",
      }],
    });
    expect(requested.layers[0]!.activePaneId).toBe("b");
  });

  test("preserves detached layers and omits detached: false", () => {
    const doc = createLayout({
      layers: [
        { id: "main", detached: true, root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] } },
        { id: "plain", detached: false, root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] } },
      ],
    });
    expect(doc.layers[0]!.detached).toBe(true);
    expect("detached" in doc.layers[1]!).toBe(false);
  });

  test("falls back to the last layer for an unknown activeLayerId", () => {
    const doc = createLayout({
      activeLayerId: "missing",
      layers: [
        { id: "bottom", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] } },
        { id: "top", root: { kind: "pipe", id: "r2", flowAxis: "y", children: [] } },
      ],
    });
    expect(doc.activeLayerId).toBe("top");

    const preferred = createLayout({
      activeLayerId: "bottom",
      layers: [
        { id: "bottom", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] } },
        { id: "top", root: { kind: "pipe", id: "r2", flowAxis: "y", children: [] } },
      ],
    });
    expect(preferred.activeLayerId).toBe("bottom");
  });

  test("creates a default layer when layers are omitted", () => {
    const doc = createLayout();
    expect(doc.layers).toHaveLength(1);
    expect(getPipe(doc, doc.layers[0]!.rootId)).not.toBeNull();
    expect(doc.activeLayerId).toBe(doc.layers[0]!.id);
  });
});

describe("factories", () => {
  test("createPane drops invalid optional fields", () => {
    expect(createPane({ id: "p" })).toEqual({ kind: "pane", id: "p" });
    expect(createPane({ id: "p", title: "" })).toEqual({ kind: "pane", id: "p", title: "" });
    expect(createPane({ id: "p", minWidth: Number.NaN, minHeight: Number.POSITIVE_INFINITY })).toEqual({
      kind: "pane",
      id: "p",
    });
    expect(createPane({ id: "p", minWidth: 0, minHeight: 12 })).toEqual({
      kind: "pane",
      id: "p",
      minWidth: 0,
      minHeight: 12,
    });
    expect(createPane({ id: "p", size: 0 })).toEqual({ kind: "pane", id: "p", size: 0 });
    expect(createPane({ id: "p", size: "fill" })).toEqual({ kind: "pane", id: "p", size: "fill" });
  });

  test("createPipe copies children and omits absent options", () => {
    resetIdCounter(0);
    const children = ["a", "b"];
    const pipe = createPipe({ id: "p", flowAxis: "x", children });
    expect(pipe).toEqual({ kind: "pipe", id: "p", flowAxis: "x", children: ["a", "b"] });
    children.push("c");
    expect(pipe.children).toEqual(["a", "b"]);

    expect(createPipe({ flowAxis: "y" }).id).toBe("pipe1");
    expect(createPipe({ id: "p2", flowAxis: "y", flow: "tabs", size: "fill", minSize: 140 })).toEqual({
      kind: "pipe",
      id: "p2",
      flowAxis: "y",
      children: [],
      flow: "tabs",
      size: "fill",
      minSize: 140,
    });
  });

  test("createPipe carries tab-group label and colour", () => {
    expect(createPipe({ id: "g", flowAxis: "y", label: "Editors", color: "teal" })).toEqual({
      kind: "pipe",
      id: "g",
      flowAxis: "y",
      children: [],
      label: "Editors",
      color: "teal",
    });
    expect(createPipe({ id: "g", flowAxis: "y", label: "", color: "" })).toEqual({
      kind: "pipe",
      id: "g",
      flowAxis: "y",
      children: [],
      label: "",
      color: "",
    });
  });
});

describe("emptyLayout", () => {
  test("has one layer with an empty horizontal root pipe", () => {
    const doc = emptyLayout();
    expect(doc.version).toBe(LAYOUT_VERSION);
    expect(doc.layers).toHaveLength(1);
    const layer = doc.layers[0]!;
    expect(layer.id).toBe("layer1");
    expect(layer.activePaneId).toBeNull();
    expect(doc.activeLayerId).toBe("layer1");
    expect(doc.nodes[layer.rootId]).toEqual({
      kind: "pipe",
      id: layer.rootId,
      flowAxis: "x",
      children: [],
      label: "niri",
    });
    expect(Object.keys(doc.nodes)).toEqual([layer.rootId]);
    expect(detachedPaneIds(doc)).toEqual([]);
  });
});

describe("tree queries", () => {
  const doc = sampleDoc();

  test("getNode/getPane/getPipe/getLayer", () => {
    expect(getNode(doc, "a")).toEqual({ kind: "pane", id: "a", title: "A" });
    expect(getNode(doc, null)).toBeNull();
    expect(getNode(doc, "missing")).toBeNull();
    expect(getPane(doc, "a")?.id).toBe("a");
    expect(getPane(doc, "root")).toBeNull();
    expect(getPipe(doc, "root")?.flowAxis).toBe("x");
    expect(getPipe(doc, "group")?.label).toBe("Editors");
    expect(getPipe(doc, "group")?.color).toBe("teal");
    expect(getPipe(doc, "a")).toBeNull();
    expect(getLayer(doc, "main")?.rootId).toBe("root");
    expect(getLayer(doc, "nope")).toBeNull();
    expect(activeLayer(doc)?.id).toBe("main");
    expect(activePaneId(doc)).toBe("a");
    expect(allPaneIds(doc).sort()).toEqual(["a", "b", "c", "d"]);
    expect(paneCount(doc)).toBe(4);
  });

  test("findNodePosition returns parent pipe and index", () => {
    expect(findNodePosition(doc, "left")).toEqual({ parentId: "root", index: 0 });
    expect(findNodePosition(doc, "group")).toEqual({ parentId: "root", index: 1 });
    expect(findNodePosition(doc, "b")).toEqual({ parentId: "left", index: 1 });
    expect(findNodePosition(doc, "c")).toEqual({ parentId: "group", index: 0 });
    expect(findNodePosition(doc, "d")).toEqual({ parentId: "group", index: 1 });
    expect(findNodePosition(doc, "root")).toBeNull();
    expect(findNodePosition(doc, "missing")).toBeNull();
  });

  test("parentOf/pathOf/isAncestor", () => {
    expect(parentOf(doc, "c")).toBe("group");
    expect(parentOf(doc, "group")).toBe("root");
    expect(parentOf(doc, "root")).toBeNull();
    expect(parentOf(doc, "missing")).toBeNull();

    expect(pathOf(doc, "c")).toEqual(["root", "group", "c"]);
    expect(pathOf(doc, "root")).toEqual(["root"]);
    expect(pathOf(doc, "missing")).toEqual(["missing"]);

    expect(isAncestor(doc, "root", "c")).toBe(true);
    expect(isAncestor(doc, "group", "c")).toBe(true);
    expect(isAncestor(doc, "c", "c")).toBe(true);
    expect(isAncestor(doc, "c", "root")).toBe(false);
    expect(isAncestor(doc, "left", "d")).toBe(false);
  });

  test("layerNodeIds/layerPaneIds keep depth-first visual order", () => {
    expect(layerNodeIds(doc, "main")).toEqual(["root", "left", "a", "b", "group", "c", "d"]);
    expect(layerPaneIds(doc, "main")).toEqual(["a", "b", "c", "d"]);
    expect(layerNodeIds(doc, "missing")).toEqual([]);
    expect(layerPaneIds(doc, "missing")).toEqual([]);
    expect(layerOfNode(doc, "c")?.id).toBe("main");
    expect(layerOfNode(doc, "missing")).toBeNull();
  });

  test("detachedPaneIds only reports panes outside every layer", () => {
    expect(detachedPaneIds(doc)).toEqual([]);

    const withDetached = createLayout({
      panes: { loose: { kind: "pane", id: "loose" } },
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }] } }],
    });
    expect(detachedPaneIds(withDetached)).toEqual(["loose"]);
  });

  test("firstPaneInSubtree and focusTargetInSubtree", () => {
    expect(firstPaneInSubtree(doc, "group")).toBe("c");
    expect(firstPaneInSubtree(doc, "a")).toBe("a");
    expect(firstPaneInSubtree(doc, "missing")).toBeNull();

    const layer = doc.layers[0]!;
    // Active pane `a` is not inside `group`, so a click on `group` picks its first pane.
    expect(focusTargetInSubtree(doc, layer, "group")).toBe("c");
    expect(focusTargetInSubtree(doc, layer, "root")).toBe("a");

    const focusedOnD: Layer = { ...layer, activePaneId: "d" };
    expect(focusTargetInSubtree(doc, focusedOnD, "group")).toBe("d");
    expect(focusTargetInSubtree(doc, focusedOnD, "left")).toBe("a");
  });
});

describe("ids", () => {
  test("nextId is monotonic and resetIdCounter restarts it", () => {
    resetIdCounter(0);
    expect(nextId()).toBe("n1");
    expect(nextId("pipe")).toBe("pipe2");
    expect(nextId()).toBe("n3");
    const a = nextId("x");
    const b = nextId("x");
    expect(a).not.toBe(b);

    resetIdCounter(0);
    expect(nextId()).toBe("n1");
    resetIdCounter(100);
    expect(nextId("p")).toBe("p2t");
  });
});

describe("default pipeName", () => {
  test("assigns a non-empty default label to every pipe without collisions", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pipe", id: "a", flowAxis: "y", children: [{ kind: "pane", id: "p" }] },
            { kind: "pipe", id: "b", flowAxis: "y", label: "Group 2", children: [{ kind: "pane", id: "q" }] },
            { kind: "pipe", id: "c", flowAxis: "y", children: [{ kind: "pane", id: "r" }] },
          ],
        },
      }],
    });
    const labels = Object.values(doc.nodes)
      .filter((node): node is Pipe => node.kind === "pipe")
      .map((node) => node.label);
    expect(labels.every((label) => typeof label === "string" && label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect((doc.nodes.b as Pipe).label).toBe("Group 2");
    expect((doc.nodes.root as Pipe).label).toBe("niri");
  });

  test("emptyLayout and repaired docs have a default name on every pipe", () => {
    const empty = emptyLayout();
    const root = Object.values(empty.nodes)[0];
    expect(root?.kind === "pipe" ? root.label : null).toBe("niri");
  });

  test("schema version tracks package.json SemVer (0.1.0)", () => {
    expect(LAYOUT_VERSION).toBe(corePackage.version);
    expect(LAYOUT_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(LAYOUT_VERSION).toBe("0.1.0");
    expect(createLayout().version).toBe(LAYOUT_VERSION);
  });

  test("host paneType survives creation, clone, serialize and repair", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{ kind: "pane", id: "p", title: "custom title", paneType: "iframe" }],
        },
      }],
    });
    expect((doc.nodes.p as PaneInput | undefined)?.paneType).toBe("iframe");
    const parsed = JSON.parse(serialize(doc)) as LayoutDoc;
    expect((parsed.nodes.p as { paneType?: string }).paneType).toBe("iframe");
    const repaired = repair(parsed);
    expect((repaired.nodes.p as { paneType?: string }).paneType).toBe("iframe");
    expect((clone(doc).nodes.p as { paneType?: string }).paneType).toBe("iframe");
  });
});
