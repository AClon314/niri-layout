import { describe, expect, test } from "bun:test";
import {
  LAYOUT_VERSION,
  assertValid,
  clone,
  computeGeometry,
  createLayout,
  deserialize,
  emptyLayout,
  repair,
  serialize,
  validate,
  type LayoutDoc,
} from "../src/index.ts";

function goodDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pipe", id: "left", flowAxis: "y", size: 300, children: [{ kind: "pane", id: "a", title: "A" }, { kind: "pane", id: "b" }] },
          {
            kind: "pipe",
            id: "group",
            flowAxis: "y",
            size: 320,
            label: "Editors",
            color: "teal",
            children: [{ kind: "pane", id: "c" }],
          },
        ],
      },
    }],
  });
}

/** Parse the deterministic serialization so tests can corrupt it freely. */
function rawDoc(): Record<string, any> {
  return JSON.parse(serialize(goodDoc())) as Record<string, any>;
}

function pipeChildren(doc: LayoutDoc, id: string): string[] {
  const node = doc.nodes[id];
  return node?.kind === "pipe" ? node.children : [];
}

function isUsable(doc: LayoutDoc): void {
  expect(doc.version).toBe(LAYOUT_VERSION);
  expect(doc.layers.length).toBeGreaterThanOrEqual(1);
  expect(doc.layers.some((layer) => layer.id === doc.activeLayerId)).toBe(true);
  for (const layer of doc.layers) {
    expect(doc.nodes[layer.rootId]?.kind).toBe("pipe");
  }
  expect(validate(doc).ok).toBe(true);
  expect(() => computeGeometry(doc)).not.toThrow();
}

describe("validate", () => {
  test("accepts documents produced by createLayout/emptyLayout", () => {
    expect(validate(goodDoc())).toEqual({ ok: true, errors: [] });
    expect(validate(emptyLayout())).toEqual({ ok: true, errors: [] });
    expect(validate(createLayout())).toEqual({ ok: true, errors: [] });
    const layered = createLayout({
      layers: [
        { id: "l0", root: { kind: "pipe", id: "r0", flowAxis: "x", children: [{ kind: "pane", id: "p0" }] } },
        { id: "l1", detached: true, root: { kind: "pipe", id: "r1", flowAxis: "y", style: undefined } as never },
      ],
      activeLayerId: "l0",
    });
    expect(validate(layered).ok).toBe(true);
  });

  test("rejects non-objects without throwing", () => {
    expect(validate(null)).toEqual({ ok: false, errors: ["doc: expected an object"] });
    expect(validate("doc").ok).toBe(false);
    expect(validate(42).ok).toBe(false);
    expect(validate([]).ok).toBe(false);
  });

  test("reports a wrong version", () => {
    const raw = rawDoc();
    raw.version = 1;
    const result = validate(raw);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("version: expected 0.1.0, got 1");
  });

  test("reports duplicate layer ids and a bad activeLayerId", () => {
    const raw = rawDoc();
    raw.layers.push({ id: "L", rootId: "root", activePaneId: null });
    expect(validate(raw).errors.some((error) => error.includes("duplicate layer id L"))).toBe(true);

    const other = rawDoc();
    other.activeLayerId = "ghost";
    expect(validate(other).errors).toContain("activeLayerId: ghost is not a layer");
  });

  test("reports unknown and non-pipe layer roots", () => {
    const unknown = rawDoc();
    unknown.layers[0].rootId = "ghost";
    expect(validate(unknown).errors).toContain("layers[0].rootId: unknown node ghost");

    const paneRoot = rawDoc();
    paneRoot.layers[0].rootId = "a";
    expect(validate(paneRoot).errors).toContain("layers[0].rootId: must be a pipe or stack");
  });

  test("reports unknown children, duplicate children and cycles", () => {
    const unknownChild = rawDoc();
    unknownChild.nodes.root.children.push("ghost");
    expect(validate(unknownChild).errors).toContain("nodes.root.children: unknown node ghost");

    const duplicateChild = rawDoc();
    duplicateChild.nodes.root.children.push("left");
    expect(validate(duplicateChild).errors).toContain("nodes.root.children: duplicate child left");

    const cycle: LayoutDoc = {
      version: LAYOUT_VERSION,
      layers: [{ id: "L", rootId: "r", activePaneId: null }],
      nodes: {
        r: { kind: "pipe", id: "r", flowAxis: "x", children: ["p"] },
        p: { kind: "pipe", id: "p", flowAxis: "y", children: ["r"] },
      },
      activeLayerId: "L",
    };
    expect(validate(cycle).errors.some((error) => error.includes("cycle at"))).toBe(true);
    expect(() => validate(cycle)).not.toThrow();
  });

  test("reports duplicate pane placement", () => {
    const raw = rawDoc();
    raw.nodes.root.children.push("a");
    const result = validate(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((error) => error.includes("pane a is placed twice"))).toBe(true);
  });

  test("reports invalid pipe metadata and detached layer types", () => {
    const raw = rawDoc();
    raw.nodes.group.label = 7;
    raw.nodes.group.color = {};
    raw.nodes.group.detached = true;
    raw.layers[0].detached = "yes";
    const errors = validate(raw).errors;
    expect(errors).toContain("nodes.group.label: expected a non-empty pipe name");
    expect(errors).toContain("nodes.group.color: expected string");
    expect(errors).toContain("layers[0].detached: expected boolean");

    const detached = rawDoc();
    detached.layers[0].detached = true;
    detached.layers.push({ id: "L2", rootId: "r2", activePaneId: null });
    detached.nodes.r2 = { kind: "pipe", id: "r2", flowAxis: "x", label: "live", children: [] };
    detached.activeLayerId = "L2";
    expect(validate(detached).ok).toBe(true);
  });

  test("reports invalid sizes, axes, flows and metadata types", () => {
    const raw = rawDoc();
    raw.nodes.a.size = -1;
    raw.nodes.a.minWidth = -2;
    raw.nodes.a.title = 7;
    raw.nodes.left.minSize = Number.POSITIVE_INFINITY;
    raw.nodes.left.flowAxis = "z";
    raw.nodes.left.flow = "squeeze";
    raw.nodes.group.size = "huge";
    raw.nodes.group.children = {};
    const errors = validate(raw).errors;
    expect(errors).toContain("nodes.a.size: expected a number | \"fit\" | \"fill\"");
    expect(errors).toContain("nodes.a.minWidth: expected a non-negative finite number");
    expect(errors).toContain("nodes.a.title: expected string");
    expect(errors).toContain("nodes.left.minSize: expected a non-negative finite number");
    expect(errors).toContain("nodes.left.flowAxis: expected \"x\" | \"y\"");
    expect(errors).toContain("nodes.left.flow: expected \"scroll\" | \"tabs\" | null");
    expect(errors).toContain("nodes.group.size: expected a number | \"fit\" | \"fill\"");
    expect(errors).toContain("nodes.group.children: expected an array");
  });

  test("reports bad node shape and no longer accepts tabs nodes", () => {
    const mismatched = rawDoc();
    mismatched.nodes.a.id = "other";
    expect(validate(mismatched).errors).toContain("nodes.a: id mismatch (other)");

    const badKind = rawDoc();
    badKind.nodes.a.kind = "widget";
    expect(validate(badKind).errors).toContain("nodes.a.kind: expected pipe | pane | stack");

    const tabsKind = rawDoc();
    tabsKind.nodes.a.kind = "tabs";
    expect(validate(tabsKind).errors).toContain("nodes.a.kind: expected pipe | pane | stack");
  });

  test("validates layer visibility and the live active-layer invariant", () => {
    const raw = rawDoc();
    raw.layers[0].visible = "no";
    expect(validate(raw).errors).toContain("layers[0].visible: expected boolean");

    const hiddenActive = rawDoc();
    hiddenActive.layers[0].visible = false;
    const errors = validate(hiddenActive).errors;
    expect(errors).toContain("layers: expected at least one interactive live layer");
    expect(errors).toContain("activeLayerId: L must refer to an interactive live layer");

    // An unknown legacy style key is rejected/repaired away by the current schema.
    const legacy = rawDoc();
    legacy.layers[0].style = { opacity: "0.5" };
    legacy.layers[0].visible = false;
    const repaired = repair(legacy);
    expect(repaired.layers[0]!.visible).toBeUndefined();
    expect((repaired.layers[0] as unknown as { style?: unknown }).style).toBeUndefined();
    expect(repaired.activeLayerId).toBe("L");
  });

  test("validates Layer.window strictly, repairs invalid windows, and rejects window on nodes", () => {
    const valid = rawDoc();
    valid.layers[0].window = { width: 400, height: 300, state: "maximized" };
    expect(validate(valid).ok).toBe(true);

    const expectWindowError = (window: unknown) => {
      const bad = rawDoc();
      bad.layers[0].window = window;
      const result = validate(bad);
      expect(result.ok).toBe(false);
      expect(result.errors).toContain(
        'layers[0].window: expected { width, height, state?: "minimized" | "maximized" }',
      );
    };
    expectWindowError({ width: 0, height: 100 });
    expectWindowError({ width: 100, height: -1 });
    expectWindowError({ width: Number.NaN, height: 100 });
    expectWindowError({ width: 100, height: Number.POSITIVE_INFINITY });
    expectWindowError({ width: 100, height: 100, state: "normal" });
    expectWindowError({ width: 100, height: 100, extra: true });
    expectWindowError({ width: 100 });
    expectWindowError([]);
    expectWindowError(JSON.parse('{"width":100,"height":100,"__proto__":{"polluted":true}}'));

    const repairedRaw = rawDoc();
    repairedRaw.layers[0].window = { width: -1, height: 100 };
    const repaired = repair(repairedRaw);
    expect("window" in repaired.layers[0]!).toBe(false);
    expect(validate(repaired).ok).toBe(true);

    const preserved = createLayout({
      layers: [
        {
          id: "win",
          window: { width: 440, height: 330, state: "minimized" },
          root: { kind: "pipe", id: "rw", flowAxis: "x", children: [{ kind: "pane", id: "pw" }] },
        },
        {
          id: "live",
          root: { kind: "pipe", id: "rl", flowAxis: "x", children: [{ kind: "pane", id: "pl" }] },
        },
      ],
      activeLayerId: "live",
    });
    const preservedRepair = repair(JSON.parse(serialize(preserved)));
    expect(preservedRepair.layers[0]!.window).toEqual({
      width: 440,
      height: 330,
      state: "minimized",
    });
    expect(validate(preservedRepair).ok).toBe(true);
    const cloned = clone(preserved);
    expect(cloned.layers[0]!.window).toEqual(preserved.layers[0]!.window);
    expect(cloned.layers[0]!.window).not.toBe(preserved.layers[0]!.window);
    cloned.layers[0]!.window!.width = 1;
    expect(preserved.layers[0]!.window!.width).toBe(440);

    const nodeWindow = rawDoc();
    nodeWindow.nodes.a.window = { width: 10, height: 10 };
    expect(validate(nodeWindow).errors).toContain("nodes.a.window: window is a layer property");
    const pipeWindow = rawDoc();
    pipeWindow.nodes.root.window = { width: 10, height: 10 };
    expect(validate(pipeWindow).errors).toContain("nodes.root.window: window is a layer property");
    const dropped = repair(nodeWindow);
    expect((dropped.nodes.a as unknown as { window?: unknown }).window).toBeUndefined();
    expect(validate(dropped).ok).toBe(true);
  });

  test("flags detached panes (allowed but reported)", () => {
    const doc = createLayout({
      panes: { loose: { kind: "pane", id: "loose" } },
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }] } }],
    });
    const result = validate(doc);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(["nodes.loose: pane is not placed in any layer"]);
  });

  test("requires layers and a nodes object", () => {
    expect(validate({ version: "0.1.0", layers: [], nodes: {}, activeLayerId: "x" }).errors).toContain(
      "layers: expected at least one layer",
    );
    const noNodes = validate({ version: "0.1.0", layers: [{ id: "L", rootId: "r", activePaneId: null }] });
    expect(noNodes.ok).toBe(false);
    expect(noNodes.errors).toContain("nodes: expected an object");
  });
});

describe("assertValid", () => {
  test("returns valid documents and throws on invalid ones", () => {
    const doc = goodDoc();
    expect(assertValid(doc)).toBe(doc);
    expect(() => assertValid({})).toThrow(/Invalid LayoutDoc/);
    expect(() => assertValid(emptyLayout())).not.toThrow();
  });
});

describe("repair current-schema input", () => {
  test("is a no-op for documents produced by serialize", () => {
    const doc = goodDoc();
    const round = repair(JSON.parse(serialize(doc)));
    expect(serialize(round)).toBe(serialize(doc));
    expect(doc).toEqual(round);
  });

  test("accepts a future version with a v0.1.0 shape", () => {
    const doc = goodDoc();
    const raw = JSON.parse(serialize(doc)) as Record<string, unknown>;
    raw.version = 7;
    expect(serialize(repair(raw))).toBe(serialize(doc));
    expect(serialize(repair(JSON.stringify(raw)))).toBe(serialize(doc));
  });

  test("drops dangling child references", () => {
    const raw = rawDoc();
    raw.nodes.root.children.push("ghost");
    const doc = repair(raw);
    isUsable(doc);
    expect(pipeChildren(doc, "root")).toEqual(["left", "group"]);
  });

  test("drops duplicate pane placements", () => {
    const raw = rawDoc();
    raw.nodes.root.children.push("a");
    const doc = repair(raw);
    isUsable(doc);
    expect(pipeChildren(doc, "root")).toEqual(["left", "group"]);
    expect(pipeChildren(doc, "left")).toEqual(["a", "b"]);
  });

  test("repairs missing layers, layer ids and roots", () => {
    const noLayers = repair({ version: "0.1.0", nodes: { r: { kind: "pipe", id: "r", flowAxis: "x", children: [] } } });
    isUsable(noLayers);
    expect(noLayers.layers).toHaveLength(1);

    const badRoot = repair({
      version: "0.1.0",
      layers: [{ id: "L", rootId: "pane", activePaneId: "pane" }],
      nodes: { pane: { kind: "pane", id: "pane" } },
    });
    isUsable(badRoot);
    expect(badRoot.layers[0]!.rootId).not.toBe("pane");
    // The pane is unreachable from the new root, so it is dropped.
    expect(badRoot.nodes.pane).toBeUndefined();
    expect(badRoot.layers[0]!.activePaneId).toBeNull();
  });

  test("re-keys mismatched node ids and duplicate layer ids", () => {
    const raw = rawDoc();
    raw.nodes.a.id = "not-a";
    raw.layers.push({ id: "L", rootId: "root", activePaneId: null });
    const doc = repair(raw);
    isUsable(doc);
    // The renamed pane no longer matches the pipe child `a`, so it is dropped.
    expect(doc.nodes.a).toBeUndefined();
    expect(doc.nodes["not-a"]).toBeUndefined();
    expect((doc.nodes.left as { children: string[] }).children).toEqual(["b"]);
    // Ids are re-keyed from the node payload, never from the stale object key.
    expect(Object.entries(doc.nodes).every(([key, node]) => node.id === key)).toBe(true);
    expect(new Set(doc.layers.map((layer) => layer.id)).size).toBe(doc.layers.length);
    // The second layer lost its shared root and got a fresh empty pipe.
    expect(doc.layers).toHaveLength(2);
    expect(doc.layers[1]!.rootId).not.toBe(doc.layers[0]!.rootId);
    expect((doc.nodes[doc.layers[1]!.rootId] as { children: string[] }).children).toEqual([]);
  });

  test("sanitizes sizes, styles, detached and pipe metadata", () => {
    const raw = rawDoc();
    raw.nodes.a.size = "huge";
    raw.nodes.a.minWidth = -4;
    raw.nodes.b.title = 42;
    raw.nodes.left.flowAxis = "z";
    raw.nodes.left.size = {
      bad: true,
    };
    raw.nodes.group.label = 7;
    raw.nodes.group.color = [];
    raw.layers[0].visible = "no";
    raw.layers[0].detached = true;
    const doc = repair(raw);
    isUsable(doc);
    expect(doc.nodes.a?.kind).toBe("pane");
    if (doc.nodes.a?.kind !== "pane") throw new Error("unreachable");
    expect(doc.nodes.a.size).toBeUndefined();
    expect(doc.nodes.a.minWidth).toBeUndefined();
    expect(doc.nodes.b?.kind === "pane" ? doc.nodes.b.title : "unset").toBeUndefined();
    expect(doc.nodes.left?.kind === "pipe" ? doc.nodes.left.flowAxis : null).toBe("x");
    const group = doc.nodes.group;
    if (group?.kind !== "pipe") throw new Error("unreachable");
    expect(group.label).toBe("Group 2");
    expect(group.color).toBeUndefined();
    expect(doc.layers[0]!.visible).toBeUndefined();
    expect(doc.layers[0]!.detached).toBeUndefined();

    const notDetached = rawDoc();
    notDetached.layers[0].detached = "yes";
    const sanitized = repair(notDetached);
    isUsable(sanitized);
    expect(sanitized.layers[0]!.detached).toBeUndefined();
  });

  test("cuts cycles instead of handing back an unrenderable graph", () => {
    const self = repair({
      version: "0.1.0",
      layers: [{ id: "L", rootId: "r", activePaneId: null }],
      nodes: { r: { kind: "pipe", id: "r", flowAxis: "x", children: ["r"] } },
    });
    isUsable(self);
    const selfRoot = self.nodes[self.layers[0]!.rootId];
    if (selfRoot?.kind !== "pipe") throw new Error("unreachable");
    expect(selfRoot.children).toEqual([]);

    const mutual = repair({
      version: "0.1.0",
      layers: [{ id: "L", rootId: "a", activePaneId: null }],
      nodes: {
        a: { kind: "pipe", id: "a", flowAxis: "x", children: ["b"] },
        b: { kind: "pipe", id: "b", flowAxis: "y", children: ["a"] },
      },
    });
    isUsable(self);
    isUsable(mutual);
    const a = mutual.nodes.a;
    const b = mutual.nodes.b;
    if (a?.kind !== "pipe" || b?.kind !== "pipe") throw new Error("unreachable");
    expect(a.children).toEqual(["b"]);
    expect(b.children).toEqual([]);
  });
});

describe("repair garbage", () => {
  test("never throws and always boots", () => {
    const inputs: unknown[] = [
      undefined,
      null,
      42,
      [],
      "nope",
      "{bad json",
      "",
      {},
      { version: "x" },
      { version: 2 },
      { version: 2, layers: [{ id: "L" }] },
      { version: 2, nodes: "not an object" },
      { version: 2, layers: "not an array", nodes: {} },
      {
        version: 2,
        layers: [{ id: "L", rootId: "t", activePaneId: "x" }],
        nodes: { t: { kind: "tabs", id: "t", groups: [{ id: "g", paneIds: ["x"] }] }, x: { kind: "pane", id: "x" } },
      },
      { version: 99, layers: [{ id: "L", rootId: "missing", activePaneId: 7 }], nodes: {} },
      { version: 1, columns: [null, 5, { id: "c" }], panes: "x" },
    ];
    for (const input of inputs) {
      let doc: LayoutDoc | null = null;
      expect(() => {
        doc = repair(input);
      }).not.toThrow();
      isUsable(doc!);
    }
  });

  test("keeps a valid layer when only the version is unknown", () => {
    const raw = rawDoc();
    raw.version = 42;
    expect(serialize(repair(raw))).toBe(serialize(goodDoc()));
  });
});

describe("serialize / deserialize", () => {
  test("round-trips exactly", () => {
    const doc = goodDoc();
    const text = serialize(doc);
    expect(serialize(clone(doc))).toBe(text);
    const parsed = JSON.parse(text) as LayoutDoc;
    expect(parsed).toEqual(doc);

    const result = deserialize(text);
    expect(result.errors).toEqual([]);
    expect(serialize(result.doc)).toBe(text);
  });

  test("serializes keys in a stable order", () => {
    const text = serialize(goodDoc());
    const nodeKeys = Object.keys((JSON.parse(text) as LayoutDoc).nodes);
    expect(nodeKeys).toEqual([...nodeKeys].sort());
    expect(text.indexOf('"nodes"')).toBeLessThan(text.indexOf('"activeLayerId"'));
  });

  test("round-trips pipe metadata and detached layers", () => {
    const doc = createLayout({
      layers: [
        {
          id: "main",
          visible: false,
          detached: true,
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
              children: [{ kind: "pane", id: "a" }],
            }],
          },
        },
        {
          id: "live",
          root: { kind: "pipe", id: "live-root", flowAxis: "x", children: [] },
        },
      ],
      activeLayerId: "live",
    });
    const text = serialize(doc);
    expect(text).toContain('"visible":false');
    expect(text).toContain('"detached":true');
    expect(text).toContain('"label":"Editors"');
    expect(text).toContain('"color":"teal"');
    const result = deserialize(text);
    expect(result.errors).toEqual([]);
    expect(serialize(result.doc)).toBe(text);
  });

  test("deserialize reports parse errors and still returns a usable doc", () => {
    const broken = deserialize("{not json");
    expect(broken.errors).toHaveLength(1);
    expect(broken.errors[0]!.startsWith("parse:")).toBe(true);
    isUsable(broken.doc);
  });

  test("deserialize reports validation errors but keeps what it can", () => {
    const raw = rawDoc();
    raw.version = 1;
    const result = deserialize(JSON.stringify(raw));
    expect(result.errors.length).toBeGreaterThan(0);
    isUsable(result.doc);
  });
});

describe("clone", () => {
  test("breaks shared arrays and objects", () => {
    const doc = goodDoc();
    const copy = clone(doc);
    expect(copy).toEqual(doc);
    expect(copy).not.toBe(doc);
    expect(copy.nodes).not.toBe(doc.nodes);

    const copyRoot = copy.nodes.root;
    if (copyRoot?.kind !== "pipe") throw new Error("unreachable");
    copyRoot.children.push("extra");
    expect((doc.nodes.root as { children: string[] }).children).toEqual(["left", "group"]);

    const copyGroup = copy.nodes.group;
    if (copyGroup?.kind !== "pipe") throw new Error("unreachable");
    copyGroup.children.push("b");
    copyGroup.label = "changed";
    const originalGroup = doc.nodes.group;
    if (originalGroup?.kind !== "pipe") throw new Error("unreachable");
    expect(originalGroup.children).toEqual(["c"]);
    expect(originalGroup.label).toBe("Editors");
    expect(originalGroup.color).toBe("teal");

    copy.nodes.a = { kind: "pane", id: "a", title: "Z" };
    expect((doc.nodes.a as { title?: string }).title).toBe("A");

    copy.layers[0]!.visible = false;
    expect(doc.layers[0]!.visible).toBeUndefined();
  });

  test("clones visible false and detached", () => {
    const doc = goodDoc();
    doc.layers[0]!.visible = false;
    doc.layers[0]!.detached = true;
    const copy = clone(doc);
    expect(copy.layers[0]!.visible).toBe(false);
    expect(copy.layers[0]!.detached).toBe(true);
    copy.layers[0]!.visible = true;
    expect(doc.layers[0]!.visible).toBe(false);
  });
});

describe("per-pipe resizeMode trait persistence", () => {
  test("serializes on the root pipe, inherits into children, and repairs bad values", () => {
    const doc = createLayout({
      resizeMode: "split",
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{ kind: "pipe", id: "g", flowAxis: "y", children: [{ kind: "pane", id: "p" }] }],
        },
      }],
    });
    expect((doc.nodes.root as { resizeMode?: string }).resizeMode).toBe("split");
    expect((doc.nodes.g as { resizeMode?: string }).resizeMode).toBeUndefined();
    const text = serialize(doc);
    expect(text).toContain('"resizeMode":"split"');
    const repaired = repair(JSON.parse(text));
    expect((repaired.nodes.root as { resizeMode?: string }).resizeMode).toBe("split");
    expect(serialize(repaired)).toBe(text);

    const raw = JSON.parse(text) as { resizeMode?: unknown; nodes: Record<string, Record<string, unknown>> };
    raw.resizeMode = "split";
    raw.nodes.g!.resizeMode = "bogus";
    const errors = validate(raw).errors;
    expect(errors).toContain("resizeMode: unknown field");
    expect(errors).toContain('nodes.g.resizeMode: expected "push" | "split" | null');
    const dropped = repair(raw);
    expect((dropped as unknown as { resizeMode?: unknown }).resizeMode).toBeUndefined();
    expect((dropped.nodes.g as { resizeMode?: string }).resizeMode).toBeUndefined();
    expect((dropped.nodes.root as { resizeMode?: string }).resizeMode).toBe("split");
  });

  test("push/auto defaults are omitted from convenience creation; legacy top-level aliases are rejected", () => {
    const base = createLayout({
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "p" }] },
      }],
    });
    expect((base.nodes.root as { resizeMode?: string }).resizeMode).toBeUndefined();
    expect(serialize(base)).not.toContain("resizeMode");
    const explicitPush = createLayout({
      resizeMode: "push",
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "p" }] },
      }],
    });
    expect((explicitPush.nodes.root as { resizeMode?: string }).resizeMode).toBeUndefined();
    expect(serialize(explicitPush)).not.toContain("resizeMode");
    for (const legacy of ["extend", "resize"]) {
      const raw = { ...base, resizeMode: legacy };
      expect(validate(raw).errors).toContain("resizeMode: unknown field");
      expect((repair(raw) as unknown as { resizeMode?: unknown }).resizeMode).toBeUndefined();
    }
    const nestedRaw = JSON.parse(serialize(base)) as { nodes: Record<string, Record<string, unknown>> };
    nestedRaw.nodes.root!.resizeMode = "push";
    expect(validate(nestedRaw).ok).toBe(true);
    expect(serialize(repair(nestedRaw))).toContain('"resizeMode":"push"');
  });
});
