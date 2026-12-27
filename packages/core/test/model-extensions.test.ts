import { describe, expect, test } from "bun:test";
import {
  DEFAULT_AUTO_CLOSE_EMPTY,
  DEFAULT_LAYOUT_OPTIONS,
  LAYOUT_VERSION,
  applyCommand,
  clone,
  computeGeometry,
  createHistory,
  createLayout,
  createPipe,
  defaultPipeTraits,
  describeCommand,
  deserialize,
  intrinsicExtent,
  isGapValue,
  isHistoryNeutralCommand,
  parseBranchPayload,
  repair,
  resolveDragBackend,
  resolveGapPx,
  resolvePipeTraits,
  serialize,
  serializeBranch,
  validate,
  validateBranchPayload,
  validateCommand,
  type GapValue,
  type LayoutDoc,
  type Pipe,
} from "../src/index.ts";

const GEOM = {
  ...DEFAULT_LAYOUT_OPTIONS,
  gap: 7,
  padding: 0,
  scrollPadding: 0,
  viewportWidth: 1000,
  viewportHeight: 500,
  headerSize: 20,
  minPipeSize: 0,
  minPaneWidth: 0,
  minPaneHeight: 0,
  defaultPaneExtent: 100,
};

describe("autoCloseEmpty inherited pipe trait", () => {
  test("defaults to true, inherits, overrides and resets null to the default", () => {
    expect(DEFAULT_AUTO_CLOSE_EMPTY).toBe(true);
    expect(defaultPipeTraits().autoCloseEmpty).toBe(true);
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            autoCloseEmpty: false,
            children: [
              { kind: "pipe", id: "inherit", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
              {
                kind: "pipe",
                id: "override",
                flowAxis: "y",
                autoCloseEmpty: true,
                children: [{ kind: "pane", id: "b" }],
              },
              {
                kind: "pipe",
                id: "reset",
                flowAxis: "y",
                autoCloseEmpty: null,
                children: [{ kind: "pane", id: "c" }],
              },
            ],
          },
        },
      ],
    });
    expect((doc.nodes.root as Pipe).autoCloseEmpty).toBe(false);
    expect(resolvePipeTraits(doc, "root").autoCloseEmpty).toBe(false);
    expect(resolvePipeTraits(doc, "inherit").autoCloseEmpty).toBe(false);
    expect(resolvePipeTraits(doc, "override").autoCloseEmpty).toBe(true);
    expect(resolvePipeTraits(doc, "reset").autoCloseEmpty).toBe(true);
    expect((doc.nodes.reset as Pipe).autoCloseEmpty).toBeNull();
    expect(validate(doc).ok).toBe(true);
    expect(repair(serialize(doc)).nodes.reset).toMatchObject({ autoCloseEmpty: null });
    expect(deserialize(serialize(doc)).doc.nodes.override).toMatchObject({
      autoCloseEmpty: true,
    });
  });

  test("createPipe and createLayout preserve false/null and drop invalid values", () => {
    expect(createPipe({ id: "p", flowAxis: "x", autoCloseEmpty: false })).toMatchObject({
      autoCloseEmpty: false,
    });
    expect(createPipe({ id: "p", flowAxis: "x", autoCloseEmpty: null })).toMatchObject({
      autoCloseEmpty: null,
    });
    expect(
      createPipe({ id: "p", flowAxis: "x", autoCloseEmpty: "no" as never }),
    ).not.toHaveProperty("autoCloseEmpty");
  });

  test("setPipeTraits supports values, explicit null, inherit and no-op resolution", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            autoCloseEmpty: false,
            children: [{ kind: "pipe", id: "child", flowAxis: "y", children: [] }],
          },
        },
      ],
    });
    // Setting the already-resolved inherited value is a no-op (same doc).
    expect(
      applyCommand(doc, {
        type: "setPipeTraits",
        pipeId: "child",
        patches: [{ trait: "autoCloseEmpty", value: false }],
      }),
    ).toBe(doc);
    const stored = applyCommand(doc, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "autoCloseEmpty", value: true }],
    });
    expect((stored.nodes.child as Pipe).autoCloseEmpty).toBe(true);
    expect(resolvePipeTraits(stored, "child").autoCloseEmpty).toBe(true);
    expect(
      applyCommand(stored, {
        type: "setPipeTraits",
        pipeId: "child",
        patches: [{ trait: "autoCloseEmpty", value: true }],
      }),
    ).toBe(stored);
    const reset = applyCommand(stored, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "autoCloseEmpty", value: null }],
    });
    expect((reset.nodes.child as Pipe).autoCloseEmpty).toBeNull();
    expect(resolvePipeTraits(reset, "child").autoCloseEmpty).toBe(true);
    const inherited = applyCommand(reset, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "autoCloseEmpty", inherit: true }],
    });
    expect(inherited.nodes.child).not.toHaveProperty("autoCloseEmpty");
    expect(resolvePipeTraits(inherited, "child").autoCloseEmpty).toBe(false);
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "autoCloseEmpty", value: "yes" as never }],
      }),
    ).toBe("setPipeTraits: autoCloseEmpty must be boolean or null");
    expect(describeCommand({
      type: "setPipeTraits",
      pipeId: "root",
      patches: [{ trait: "autoCloseEmpty", value: false }],
    })).toBe("setPipeTraits root autoCloseEmpty=false");
  });

  test("validation/repair and geometry boxes carry resolved autoCloseEmpty", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            flow: "tabs",
            autoCloseEmpty: false,
            children: [
              {
                kind: "pipe",
                id: "active",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
              {
                kind: "pipe",
                id: "hiddenPipe",
                flowAxis: "y",
                autoCloseEmpty: null,
                children: [{ kind: "pane", id: "b" }],
              },
            ],
          },
        },
      ],
    });
    const geo = computeGeometry(doc, GEOM);
    expect(geo.byId.get("root")?.autoCloseEmpty).toBe(false);
    expect(geo.byId.get("active")?.autoCloseEmpty).toBe(false);
    expect(geo.byId.get("hiddenPipe")?.hidden).toBe(true);
    expect(geo.byId.get("hiddenPipe")?.autoCloseEmpty).toBe(true);

    const raw = JSON.parse(serialize(doc)) as {
      nodes: Record<string, Record<string, unknown>>;
    };
    raw.nodes.root!.autoCloseEmpty = "yes";
    const errors = validate(raw).errors;
    expect(errors.join("\n")).toContain("nodes.root.autoCloseEmpty: expected boolean or null");
    expect((repair(raw).nodes.root as Pipe).autoCloseEmpty).toBeUndefined();
  });

  test("branch payloads carry autoCloseEmpty through validation and cloning", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            autoCloseEmpty: false,
            children: [
              {
                kind: "pipe",
                id: "child",
                flowAxis: "y",
                autoCloseEmpty: null,
                children: [{ kind: "pane", id: "a" }],
              },
            ],
          },
        },
      ],
    });
    const payload = serializeBranch(doc, "child")!;
    expect((payload.nodes.child as Pipe).autoCloseEmpty).toBeNull();
    expect(validateBranchPayload(payload).ok).toBe(true);
    expect(parseBranchPayload(JSON.stringify(payload)).ok).toBe(true);
    const bad = structuredClone(payload) as unknown as {
      nodes: Record<string, Record<string, unknown>>;
    };
    bad.nodes.child!.autoCloseEmpty = 1;
    const result = validateBranchPayload(bad);
    expect(result.ok).toBe(false);
  });
});

describe("inherited dragBackend pipe trait", () => {
  const rootOf = (doc: LayoutDoc): Pipe => doc.nodes[doc.layers[0]!.rootId] as Pipe;

  test("defaults to auto, inherits/overrides/resets and persists on pipe nodes", () => {
    const base = createLayout();
    expect(defaultPipeTraits().dragBackend).toBe("auto");
    expect(resolveDragBackend(base)).toBe("auto");
    expect(rootOf(createLayout({ dragBackend: "auto" }))).not.toHaveProperty("dragBackend");

    const pointer = createLayout({ dragBackend: "pointer" });
    expect(rootOf(pointer).dragBackend).toBe("pointer");
    expect(resolveDragBackend(pointer)).toBe("pointer");
    expect(serialize(pointer)).toContain('"dragBackend":"pointer"');
    expect(rootOf(clone(pointer)).dragBackend).toBe("pointer");
    expect(rootOf(deserialize(serialize(pointer)).doc).dragBackend).toBe("pointer");
    expect(rootOf(repair(pointer)).dragBackend).toBe("pointer");

    const native = createLayout({ dragBackend: "native" });
    expect(resolveDragBackend(native)).toBe("native");

    const inheritedDoc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          dragBackend: "pointer",
          children: [
            { kind: "pipe", id: "child", flowAxis: "y", children: [] },
            { kind: "pipe", id: "reset", flowAxis: "y", dragBackend: null, children: [] },
          ],
        },
      }],
    });
    expect(resolveDragBackend(inheritedDoc, "child")).toBe("pointer");
    expect(resolveDragBackend(inheritedDoc, "reset")).toBe("auto");
    expect((inheritedDoc.nodes.reset as Pipe).dragBackend).toBeNull();
  });

  test("invalid values are rejected/repaired and top-level doc field is unknown", () => {
    const doc = createLayout() as LayoutDoc;
    const rootId = doc.layers[0]!.rootId;
    const raw = JSON.parse(serialize(doc)) as {
      nodes: Record<string, Record<string, unknown>>;
      dragBackend?: unknown;
    };
    raw.dragBackend = "pointer";
    expect(validate(raw).errors).toContain("dragBackend: unknown field");
    expect((repair(raw) as unknown as { dragBackend?: unknown }).dragBackend).toBeUndefined();

    raw.nodes[rootId]!.dragBackend = "touch";
    expect(validate(raw).errors).toContain(
      `nodes.${rootId}.dragBackend: expected "auto" | "pointer" | "native" | null`,
    );
    expect((repair(raw).nodes[rootId] as Pipe).dragBackend).toBeUndefined();

    const payload = serializeBranch(doc, rootId)! as unknown as {
      nodes: Record<string, Record<string, unknown>>;
    };
    payload.nodes[rootId]!.dragBackend = "touch";
    expect(validateBranchPayload(payload).ok).toBe(false);
    payload.nodes[rootId]!.dragBackend = "pointer";
    expect(validateBranchPayload(payload).ok).toBe(true);
  });

  test("setDragBackend command validates, applies, resets to omitted auto and is undoable", () => {
    const base = createLayout();
    const rootId = base.layers[0]!.rootId;
    expect(
      validateCommand(base, { type: "setDragBackend", mode: "touch" as never }),
    ).toBe('setDragBackend: mode must be "auto" | "pointer" | "native"');
    const pointer = applyCommand(base, { type: "setDragBackend", mode: "pointer" });
    expect((pointer.nodes[rootId] as Pipe).dragBackend).toBe("pointer");
    expect(describeCommand({ type: "setDragBackend", mode: "pointer" })).toBe(
      "setDragBackend pointer",
    );
    expect(applyCommand(pointer, { type: "setDragBackend", mode: "pointer" })).toBe(pointer);
    const native = applyCommand(pointer, { type: "setDragBackend", mode: "native" });
    expect((native.nodes[rootId] as Pipe).dragBackend).toBe("native");
    const auto = applyCommand(native, { type: "setDragBackend", mode: "auto" });
    expect((auto.nodes[rootId] as Pipe).dragBackend).toBeUndefined();
    expect(applyCommand(auto, { type: "setDragBackend", mode: "auto" })).toBe(auto);
    // Explicitly stored "auto" is cleared by an auto command.
    const explicitAuto = {
      ...native,
      nodes: {
        ...native.nodes,
        [rootId]: { ...(native.nodes[rootId] as Pipe), dragBackend: "auto" } as Pipe,
      },
    } as LayoutDoc;
    expect(
      applyCommand(explicitAuto, { type: "setDragBackend", mode: "auto" }),
    ).not.toHaveProperty("dragBackend");

    expect(isHistoryNeutralCommand({ type: "setDragBackend", mode: "pointer" })).toBe(false);
    const history = createHistory(base);
    expect(history.apply({ type: "setDragBackend", mode: "native" })).toBe(true);
    expect((history.doc.nodes[rootId] as Pipe).dragBackend).toBe("native");
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes[rootId] as Pipe).dragBackend).toBeUndefined();
    expect(history.redo()).toBe(true);
    expect((history.doc.nodes[rootId] as Pipe).dragBackend).toBe("native");
  });
});

describe("CSS string gap values", () => {
  test("isGapValue accepts px numbers, CSS length tokens and the root gap alias", () => {
    for (const value of [0, 8, 12.5, "0", "8px", "2cqmin", "50%", "1vw", "var(--layout-gap)"]) {
      expect(isGapValue(value)).toBe(true);
    }
    for (const value of [-1, Number.NaN, Infinity, "", "none", "-2px", "8em", "calc(1px)", null, {}]) {
      expect(isGapValue(value)).toBe(false);
    }
  });

  test("resolveGapPx resolves px, null, root alias, percentages, container and viewport units", () => {
    expect(resolveGapPx(12, GEOM, 400)).toBe(12);
    expect(resolveGapPx(0, GEOM, 400)).toBe(0);
    expect(resolveGapPx(null, GEOM, 400)).toBe(7);
    expect(resolveGapPx(undefined, GEOM, 400)).toBe(7);
    expect(resolveGapPx("var(--layout-gap)", GEOM, 400)).toBe(7);
    expect(resolveGapPx("8px", GEOM, 400)).toBe(8);
    expect(resolveGapPx("0", GEOM, 400)).toBe(0);
    expect(resolveGapPx("50%", GEOM, 400)).toBe(200);
    expect(resolveGapPx("10vw", GEOM, 400)).toBe(100);
    expect(resolveGapPx("10vh", GEOM, 400)).toBe(50);
    expect(resolveGapPx("10cqmin", GEOM, 400, { width: 300, height: 200 })).toBe(20);
    expect(resolveGapPx("10cqmax", GEOM, 400, { width: 300, height: 200 })).toBe(30);
  });

  test("geometry resolves string gaps to px on boxes and child spacing", () => {
    const percent = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            gap: "10%",
            children: [
              { kind: "pane", id: "a", size: 50 },
              { kind: "pane", id: "b", size: 50 },
            ],
          },
        },
      ],
    });
    const percentGeo = computeGeometry(percent, GEOM);
    const root = percentGeo.byId.get("root")!;
    // Vertical root reserves its strip (headerSize 20), so 10% resolves to 48.
    expect(root.gap).toBe(48);
    const a = percentGeo.byId.get("a")!;
    const b = percentGeo.byId.get("b")!;
    expect(b.y - (a.y + a.height)).toBe(48);

    const alias = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            gap: "var(--layout-gap)",
            children: [
              { kind: "pane", id: "a", size: 50 },
              { kind: "pane", id: "b", size: 50 },
            ],
          },
        },
      ],
    });
    const aliasGeo = computeGeometry(alias, GEOM);
    expect(aliasGeo.byId.get("root")!.gap).toBe(7);
    const aliasA = aliasGeo.byId.get("a")!;
    const aliasB = aliasGeo.byId.get("b")!;
    expect(aliasB.y - (aliasA.y + aliasA.height)).toBe(7);

    const intrinsic = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            gap: "10px",
            children: [
              { kind: "pane", id: "a" },
              { kind: "pane", id: "b" },
            ],
          },
        },
      ],
    });
    expect(intrinsicExtent(intrinsic, intrinsic.nodes.root!, "x", GEOM, {})).toBe(210);
    const intrinsicAlias = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            gap: "var(--layout-gap)",
            children: [
              { kind: "pane", id: "a" },
              { kind: "pane", id: "b" },
            ],
          },
        },
      ],
    });
    expect(intrinsicExtent(intrinsicAlias, intrinsicAlias.nodes.root!, "x", GEOM, {})).toBe(207);
  });

  test("schema validate/repair, commands, no-op resolution and serialization support string gaps", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            gap: "2cqmin",
            children: [
              {
                kind: "pipe",
                id: "child",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
            ],
          },
        },
      ],
    });
    expect((doc.nodes.root as Pipe).gap).toBe("2cqmin");
    expect(resolvePipeTraits(doc, "root").gap).toBe("2cqmin");
    expect(resolvePipeTraits(doc, "child").gap).toBe("2cqmin");
    expect(validate(doc).ok).toBe(true);
    expect(validate(deserialize(serialize(doc)).doc).ok).toBe(true);
    expect((repair(deserialize(serialize(doc)).doc).nodes.root as Pipe).gap).toBe("2cqmin");

    const updated = applyCommand(doc, {
      type: "setPipeTraits",
      pipeId: "root",
      patches: [{ trait: "gap", value: "var(--layout-gap)" as GapValue }],
    });
    expect((updated.nodes.root as Pipe).gap).toBe("var(--layout-gap)");
    expect(
      applyCommand(updated, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "gap", value: "var(--layout-gap)" }],
      }),
    ).toBe(updated);
    // Inherited explicit value matching the resolved chain is a no-op.
    expect(
      applyCommand(updated, {
        type: "setPipeTraits",
        pipeId: "child",
        patches: [{ trait: "gap", value: "var(--layout-gap)" }],
      }),
    ).toBe(updated);
    const cleared = applyCommand(updated, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "gap", value: null }],
    });
    expect((cleared.nodes.child as Pipe).gap).toBeNull();
    expect(resolvePipeTraits(cleared, "child").gap).toBeNull();
    const inherited = applyCommand(cleared, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "gap", inherit: true }],
    });
    expect(inherited.nodes.child).not.toHaveProperty("gap");
    expect(resolvePipeTraits(inherited, "child").gap).toBe("var(--layout-gap)");

    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "gap", value: "12em" as never }],
      }),
    ).toBe("setPipeTraits: gap must be a non-negative finite number, CSS length, or null");

    const raw = JSON.parse(serialize(doc)) as {
      nodes: Record<string, Record<string, unknown>>;
    };
    raw.nodes.root!.gap = "bad-gap";
    expect(validate(raw).errors.join("\n")).toContain("nodes.root.gap");
    expect((repair(raw).nodes.root as Pipe).gap).toBeUndefined();
  });

  test("branch payloads validate and carry string gap tokens", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            gap: "50%",
            children: [{ kind: "pane", id: "a" }],
          },
        },
      ],
    });
    const payload = serializeBranch(doc, "root")!;
    expect((payload.nodes.root as Pipe).gap).toBe("50%");
    expect(validateBranchPayload(payload).ok).toBe(true);
    const bad = structuredClone(payload) as unknown as {
      nodes: Record<string, Record<string, unknown>>;
    };
    bad.nodes.root!.gap = "bad-gap";
    expect(validateBranchPayload(bad).ok).toBe(false);

    // Branch validation works independently of the document version field.
    expect(payload.layoutVersion).toBe(LAYOUT_VERSION);
  });
});
