import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  computeGeometry,
  createHistory,
  describeCommand,
  createLayout,
  deserialize,
  activePipeOf,
  activeRootPipe,
  closePipeChildrenCommands,
  nodeDisplayTitle,
  pipeHasStrip,
  planPaneInsertion,
  removablePipeOf,
  repair,
  resolvePipeTraits,
  rootBranchInsertIndex,
  resolveNewPaneType,
  resolveDoubleClickInterval,
  resolveDragOutPopout,
  resolveDragBackend,
  resolveInputPriority,
  DEFAULT_INPUT_PRIORITY,
  resolveLongPressDuration,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveTitleDoubleClick,
  serialize,
  validate,
  validateCommand,
  type LayoutDoc,
  type InputPriority,
  type Pipe,
} from "../src/index.ts";

function nestedDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "a",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          flow: "tabs",
          gap: 14,
          stripPosition: "top",
          children: [
            {
              kind: "pipe",
              id: "inherit",
              flowAxis: "y",
              children: [{ kind: "pane", id: "a" }],
            },
            {
              kind: "pipe",
              id: "override",
              flowAxis: "y",
              flow: "scroll",
              gap: 4,
              stripPosition: "left",
              children: [
                { kind: "pipe", id: "grand", flowAxis: "x", children: [{ kind: "pane", id: "b" }] },
                { kind: "pane", id: "c" },
              ],
            },
            {
              kind: "pipe",
              id: "reset",
              flowAxis: "y",
              flow: null,
              gap: null,
              stripPosition: null,
              children: [{ kind: "pane", id: "d" }],
            },
          ],
        },
      },
    ],
  });
}

describe("inherited pipe traits", () => {
  test("omitted fields inherit through ancestors; null resets to defaults", () => {
    const doc = nestedDoc();
    expect(resolvePipeTraits(doc, "root")).toMatchObject({
      flow: "tabs",
      gap: 14,
      stripPosition: "top",
      maxLength: "100%",
      defaultLength: "50%",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "inherit")).toMatchObject({
      flow: "tabs",
      gap: 14,
      stripPosition: "top",
      maxLength: "100%",
      defaultLength: "fill",
      fillMinLength: "33%",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "override")).toMatchObject({
      flow: "scroll",
      gap: 4,
      stripPosition: "left",
      maxLength: "100%",
      defaultLength: "fill",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "grand")).toMatchObject({
      flow: "scroll",
      gap: 4,
      stripPosition: "left",
      maxLength: "100%",
      defaultLength: "50%",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "reset")).toMatchObject({
      flow: "scroll",
      gap: null,
      stripPosition: "bottom",
      maxLength: "100%",
      defaultLength: "fill",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    // Computed values are cached per immutable document, not stored on nodes.
    expect(resolvePipeTraits(doc, "inherit")).toBe(resolvePipeTraits(doc, "inherit"));
    expect((doc.nodes.inherit as Pipe).flow).toBeUndefined();
  });

  test("geometry uses resolved flow/gap and reports effective traits on boxes", () => {
    const doc = nestedDoc();
    // Root tabs: only the active branch (inherit -> a) is visible; other root
    // children are hidden placeholders. hidden boxes still carry resolved traits.
    const geo = computeGeometry(doc, {
      gap: 10,
      padding: 0,
      viewportWidth: 800,
      viewportHeight: 600,
      headerSize: 20,
      minPaneWidth: 50,
      minPaneHeight: 50,
      minPipeSize: 50,
      maxPipeSize: 2400,
      defaultPaneExtent: 100,
      defaultPipeSize: 400,
    });
    const root = geo.byId.get("root")!;
    expect(root.flowMode).toBe("tabs");
    expect(root.resizeMode).toBe("push");
    expect(root.gap).toBe(14);
    expect(root.stripPosition).toBe("top");
    const inherit = geo.byId.get("inherit")!;
    expect(inherit.flowMode).toBe("tabs");
    expect(inherit.resizeMode).toBe("push");
    expect(inherit.gap).toBe(14);
    expect(inherit.stripPosition).toBe("top");
    const override = geo.byId.get("override")!;
    expect(override.flowMode).toBe("scroll");
    expect(override.resizeMode).toBe("push");
    expect(override.gap).toBe(4);
    expect(override.stripPosition).toBe("left");
    const reset = geo.byId.get("reset")!;
    expect(reset.gap).toBe(10);
    expect(reset.stripPosition).toBe("bottom");
  });

  test("per-pipe gap changes child spacing; null falls back to root option gap", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            gap: 12,
            children: [
              { kind: "pane", id: "a", size: 50 },
              { kind: "pane", id: "b", size: 50 },
              {
                kind: "pipe",
                id: "col",
                flowAxis: "y",
                gap: 2,
                size: 110,
                children: [
                  { kind: "pane", id: "c", size: 50 },
                  { kind: "pane", id: "d", size: 50 },
                ],
              },
              {
                kind: "pipe",
                id: "fallback",
                flowAxis: "y",
                gap: null,
                size: 150,
                children: [
                  { kind: "pane", id: "e", size: 50 },
                  { kind: "pane", id: "f", size: 50 },
                ],
              },
            ],
          },
        },
      ],
    });
    const geo = computeGeometry(doc, { gap: 7, padding: 0, viewportWidth: 400, viewportHeight: 500, headerSize: 10 });
    expect(geo.byId.get("b")!.y - (geo.byId.get("a")!.y + geo.byId.get("a")!.height)).toBe(12);
    const col = geo.byId.get("col")!;
    const colA = geo.byId.get(col.childIds[0]!)!;
    const colB = geo.byId.get(col.childIds[1]!)!;
    expect(colB.y - (colA.y + colA.height)).toBe(2);
    const fallback = geo.byId.get("fallback")!;
    const fallbackA = geo.byId.get(fallback.childIds[0]!)!;
    const fallbackB = geo.byId.get(fallback.childIds[1]!)!;
    expect(fallbackB.y - (fallbackA.y + fallbackA.height)).toBe(7);
  });

  test("insertPipe inherits parent traits by default; explicit values and setPipeMeta gap work", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            flow: "tabs",
            gap: 16,
            stripPosition: "top",
            children: [{ kind: "pane", id: "a" }],
          },
        },
      ],
    });
    const child: Pipe = {
      kind: "pipe",
      id: "child",
      flowAxis: "y",
      label: "Child",
      children: ["b"],
    };
    const inserted = applyCommand(doc, {
      type: "insertPipe",
      pipe: child,
      parentId: "root",
      panes: [{ kind: "pane", id: "b" }],
    });
    expect(resolvePipeTraits(inserted, "child")).toMatchObject({
      flow: "tabs",
      gap: 16,
      stripPosition: "top",
      maxLength: "100%",
      defaultLength: "fill",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    const reset = applyCommand(inserted, { type: "setPipeTraits", pipeId: "child", patches: [{ trait: "gap", value: null }] });
    expect(resolvePipeTraits(reset, "child").gap).toBeNull();
    expect((reset.nodes.child as Pipe).gap).toBeNull();
    expect(
      validateCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "gap", value: -1 }] }),
    ).toBe("setPipeTraits: gap must be a non-negative finite number, CSS length, or null");
    const withGap = applyCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "gap", value: 22 }] });
    expect(resolvePipeTraits(withGap, "root").gap).toBe(22);
    expect(applyCommand(withGap, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "gap", value: 22 }] })).toBe(withGap);
  });

  test("explicit null reset writes null even when the inherited effective value matches", () => {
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
                id: "child",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
            ],
          },
        },
      ],
    });
    // Child inherits the default scroll flow, but an explicit null reset must
    // be stored so later parent overrides do not leak into the child.
    const resetFlow = applyCommand(doc, { type: "setPipeTraits", pipeId: "child", patches: [{ trait: "flow", value: null }] });
    expect((resetFlow.nodes.child as Pipe).flow).toBeNull();
    const parentTabs = applyCommand(resetFlow, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "flow", value: "tabs" }] });
    expect(resolvePipeTraits(parentTabs, "root").flow).toBe("tabs");
    expect(resolvePipeTraits(parentTabs, "child").flow).toBe("scroll");
    // Same for stripPosition / newPaneType explicit null resets.
    const resetStrip = applyCommand(doc, { type: "setPipeTraits", pipeId: "child", patches: [{ trait: "stripPosition", value: null }] });
    expect((resetStrip.nodes.child as Pipe).stripPosition).toBeNull();
    const parentTop = applyCommand(resetStrip, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "stripPosition", value: "top" }] });
    expect(resolvePipeTraits(parentTop, "child").stripPosition).toBe("bottom");
    const resetType = applyCommand(doc, { type: "setPipeTraits", pipeId: "child", patches: [{ trait: "newPaneType", value: null }] });
    expect((resetType.nodes.child as Pipe).newPaneType).toBeNull();
    const parentGraph = applyCommand(resetType, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "newPaneType", value: "graph" }] });
    expect(resolvePipeTraits(parentGraph, "child").newPaneType).toBe("shell");
  });

  test("shared operations: display title, insertion plans, branch index and close commands", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "inner",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "a", flowAxis: "y", label: "A", children: [{ kind: "pane", id: "a1", title: "A1" }] },
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                label: "Group 1",
                children: [
                  {
                    kind: "pipe",
                    id: "singleton",
                    flowAxis: "x",
                    label: "Group 2",
                    newPaneType: "graph",
                    children: [{ kind: "pane", id: "inner", title: "Inner" }],
                  },
                ],
              },
              { kind: "pane", id: "direct", title: "Direct" },
            ],
          },
        },
      ],
    });
    expect(nodeDisplayTitle(doc, "root")).toBe("niri");
    expect(nodeDisplayTitle(doc, "a")).toBe("A1"); // singleton pipe shows sole member
    expect(nodeDisplayTitle(doc, "singleton")).toBe("Inner");
    expect(nodeDisplayTitle(doc, "missing")).toBe("missing");
    expect(activeRootPipe(doc)?.id).toBe("root");
    expect(activePipeOf(doc)?.id).toBe("singleton");
    expect(removablePipeOf(doc)?.id).toBe("singleton");
    expect(removablePipeOf(doc, "inner")?.id).toBe("singleton");
    expect(rootBranchInsertIndex(doc, "root", "inner")).toBe(2);
    expect(rootBranchInsertIndex(doc, "root", "a1")).toBe(1);
    expect(rootBranchInsertIndex(doc, "root", null)).toBe(3);

    const nested = planPaneInsertion(doc);
    expect(nested).toEqual({
      traitPipeId: "singleton",
      parentId: "singleton",
      index: 1,
    });
    const explicit = planPaneInsertion(doc, { targetPipeId: "a" });
    expect(explicit).toEqual({
      traitPipeId: "a",
      parentId: "a",
      index: 1,
    });
    const nestedInsert = planPaneInsertion(doc, { activePaneId: "a1" });
    expect(nestedInsert).toEqual({
      traitPipeId: "a",
      parentId: "a",
      index: 1,
    });
    const rootActive = planPaneInsertion(doc, { activePaneId: "direct" });
    expect(rootActive).toEqual({
      traitPipeId: "root",
      parentId: "root",
      index: 3,
    });
    const empty = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    expect(planPaneInsertion(empty)).toEqual({
      traitPipeId: "root",
      parentId: "root",
      index: 0,
    });
    expect(planPaneInsertion(doc, { targetPipeId: "missing" })).toBeNull();
    expect(closePipeChildrenCommands(doc).map((cmd) => cmd.type)).toEqual([
      "removePipe",
      "removePipe",
      "removePane",
    ]);
  });

  test("newPaneType is inherited, resets on null and defaults to shell", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            newPaneType: "blank",
            children: [
              {
                kind: "pipe",
                id: "inherit",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
              {
                kind: "pipe",
                id: "override",
                flowAxis: "y",
                newPaneType: "graph",
                children: [{ kind: "pane", id: "b" }],
              },
              {
                kind: "pipe",
                id: "reset",
                flowAxis: "y",
                newPaneType: null,
                children: [{ kind: "pane", id: "c" }],
              },
            ],
          },
        },
      ],
    });
    expect(resolvePipeTraits(doc, "root").newPaneType).toBe("blank");
    expect(resolvePipeTraits(doc, "inherit").newPaneType).toBe("blank");
    expect(resolvePipeTraits(doc, "override").newPaneType).toBe("graph");
    expect(resolvePipeTraits(doc, "reset").newPaneType).toBe("shell");
    expect(resolveNewPaneType(doc, "override")).toBe("graph");
    expect(serialize(doc)).toContain('"newPaneType":"graph"');
    expect(serialize(doc)).toContain('"newPaneType":null');
    const bad = JSON.parse(serialize(doc)) as { nodes: Record<string, Record<string, unknown>> };
    bad.nodes.root!.newPaneType = "";
    expect(validate(bad).errors).toContain("nodes.root.newPaneType: expected a non-empty string or null");
    const repaired = repair(bad);
    expect((repaired.nodes.root as Pipe).newPaneType).toBeUndefined();
  });

  test("titleDoubleClick is an inheritable pipe trait, validated and serialized", () => {
    const empty = createLayout();
    expect(resolveTitleDoubleClick(empty)).toBe("niri");
    const doc = createLayout({
      titleDoubleClick: "screen",
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "inherit", flowAxis: "y", children: [] },
              { kind: "pipe", id: "override", flowAxis: "y", titleDoubleClick: "web", children: [] },
              { kind: "pipe", id: "reset", flowAxis: "y", titleDoubleClick: null, children: [] },
            ],
          },
        },
      ],
    });
    expect((doc.nodes.root as Pipe).titleDoubleClick).toBe("screen");
    expect(resolveTitleDoubleClick(doc)).toBe("screen");
    expect(resolveTitleDoubleClick(doc, "inherit")).toBe("screen");
    expect(resolveTitleDoubleClick(doc, "override")).toBe("web");
    expect(resolveTitleDoubleClick(doc, "reset")).toBe("niri");
    expect(serialize(doc)).toContain('"titleDoubleClick":"screen"');
    const raw = JSON.parse(serialize(doc)) as { nodes: Record<string, Record<string, unknown>> };
    raw.nodes.root!.titleDoubleClick = "maximize";
    expect(validate(raw).errors).toContain(
      'nodes.root.titleDoubleClick: expected "niri" | "web" | "screen" | null',
    );
    expect((repair(raw).nodes.root as Pipe).titleDoubleClick).toBeUndefined();
    expect(validate({ ...doc, titleDoubleClick: "screen" }).errors).toContain(
      "titleDoubleClick: unknown field",
    );
    const web = applyCommand(doc, { type: "setTitleDoubleClick", mode: "web" });
    expect((web.nodes.root as Pipe).titleDoubleClick).toBe("web");
    expect(applyCommand(web, { type: "setTitleDoubleClick", mode: "web" })).toBe(web);
    const niri = applyCommand(web, { type: "setTitleDoubleClick", mode: "niri" });
    expect((niri.nodes.root as Pipe).titleDoubleClick).toBeUndefined();
    expect(applyCommand(niri, { type: "setTitleDoubleClick", mode: "niri" })).toBe(niri);
    const nested = applyCommand(niri, {
      type: "setTitleDoubleClick",
      mode: "screen",
      pipeId: "override",
    });
    expect((nested.nodes.override as Pipe).titleDoubleClick).toBe("screen");
    expect(resolveTitleDoubleClick(nested)).toBe("niri");
    expect(resolveTitleDoubleClick(nested, "override")).toBe("screen");
    expect(
      validateCommand(doc, {
        type: "setTitleDoubleClick",
        mode: "bogus" as unknown as "niri",
      }),
    ).toBe('setTitleDoubleClick: mode must be "niri" | "web" | "screen"');
    expect(
      validateCommand(doc, {
        type: "setTitleDoubleClick",
        mode: "web",
        pipeId: "ghost",
      }),
    ).toContain("unknown pipe");
  });

  test("resizeMode is an inheritable pipe trait on every pipe", () => {
    const doc = createLayout({
      resizeMode: "split",
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "inherit", flowAxis: "y", children: [] },
              { kind: "pipe", id: "override", flowAxis: "y", resizeMode: "push", children: [] },
              { kind: "pipe", id: "reset", flowAxis: "y", resizeMode: null, children: [] },
              { kind: "pane", id: "a" },
            ],
          },
        },
      ],
    });
    expect((doc.nodes.root as Pipe).resizeMode).toBe("split");
    expect(resolveResizeMode(doc)).toBe("split");
    expect(resolveResizeMode(doc, "inherit")).toBe("split");
    expect(resolveResizeMode(doc, "override")).toBe("push");
    expect(resolveResizeMode(doc, "reset")).toBe("push");
    const geo = computeGeometry(doc, {
      gap: 8,
      padding: 0,
      viewportWidth: 800,
      viewportHeight: 600,
      headerSize: 20,
      minPaneWidth: 50,
      minPaneHeight: 50,
      minPipeSize: 50,
      maxPipeSize: 2400,
      defaultPaneExtent: 100,
      defaultPipeSize: 400,
    });
    expect(geo.byId.get("root")!.resizeMode).toBe("split");
    expect(geo.byId.get("inherit")!.resizeMode).toBe("split");
    expect(geo.byId.get("override")!.resizeMode).toBe("push");
    expect(geo.byId.get("reset")!.resizeMode).toBe("push");
    const nested = applyCommand(doc, {
      type: "setResizeMode",
      mode: "split",
      pipeId: "override",
    });
    expect((nested.nodes.override as Pipe).resizeMode).toBe("split");
    expect(resolveResizeMode(nested, "override")).toBe("split");
    expect(resolveResizeMode(createLayout())).toBe("push");
  });

  test("validate/repair/serialize preserve null and explicit inherited fields", () => {
    const doc = nestedDoc();
    expect(validate(doc).ok).toBe(true);
    const text = serialize(doc);
    expect(text).toContain('"flow":null');
    expect(text).toContain('"gap":null');
    expect(text).toContain('"stripPosition":"top"');
    expect(text).toContain('"stripPosition":"left"');
    expect(text).toContain('"stripPosition":null');
    const round = deserialize(text);
    expect(round.errors).toEqual([]);
    expect(serialize(round.doc)).toBe(text);
    expect((round.doc.nodes.reset as Pipe).gap).toBeNull();
    const bad = JSON.parse(text) as { nodes: Record<string, Record<string, unknown>> };
    bad.nodes.root!.gap = -5;
    bad.nodes.root!.flow = "stretch";
    bad.nodes.root!.stripPosition = "diagonal";
    const errors = validate(bad).errors;
    expect(errors.join("\n")).toContain("nodes.root.gap");
    expect(errors.join("\n")).toContain("nodes.root.flow");
    expect(errors.join("\n")).toContain("nodes.root.stripPosition");
    const repaired = repair(bad);
    expect((repaired.nodes.root as Pipe).gap).toBeUndefined();
    expect((repaired.nodes.root as Pipe).flow).toBeUndefined();
    expect((repaired.nodes.root as Pipe).stripPosition).toBeUndefined();
  });
});

describe("defaultLength and minLength traits", () => {
  function lengthDoc(extra: Record<string, unknown> = {}): LayoutDoc {
    return createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          ...extra,
          children: [
            { kind: "pane", id: "a" },
            { kind: "pane", id: "b" },
          ],
        },
      }],
    });
  }

  test("defaults: horizontal root defaultLength 50%, vertical auto fill, fillMinLength 33%, minLength null", () => {
    const doc = lengthDoc();
    expect(resolvePipeTraits(doc, "root")).toMatchObject({
      defaultLength: "50%",
      minLength: null,
    });
    const vertical = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "y",
          children: [{ kind: "pipe", id: "col", flowAxis: "y", children: [{ kind: "pane", id: "a" }] }],
        },
      }],
    });
    expect(resolvePipeTraits(vertical, "root").defaultLength).toBe("fill");
    expect(resolvePipeTraits(vertical, "col").defaultLength).toBe("fill");
    expect(resolvePipeTraits(vertical, "root").fillMinLength).toBe("33%");
    expect(resolvePipeTraits(vertical, "col").fillMinLength).toBe("33%");
  });

  test("defaultLength/minLength inherit, override, reset via null, and serialize/repair", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          defaultLength: "30%",
          minLength: "120px",
          children: [
            {
              kind: "pipe",
              id: "inherit",
              flowAxis: "y",
              children: [{ kind: "pane", id: "a" }],
            },
            {
              kind: "pipe",
              id: "override",
              flowAxis: "y",
              defaultLength: "220px",
              minLength: "200px",
              children: [{ kind: "pane", id: "b" }],
            },
            {
              kind: "pipe",
              id: "reset",
              flowAxis: "y",
              defaultLength: null,
              minLength: null,
              children: [{ kind: "pane", id: "c" }],
            },
          ],
        },
      }],
    });
    // Same-axis inheritance: root is x, so y children keep their axis default
    // "fill" instead of leaking the horizontal 30% width as a height.
    expect(resolvePipeTraits(doc, "inherit")).toMatchObject({
      defaultLength: "fill",
      minLength: "120px",
    });
    expect(resolvePipeTraits(doc, "override")).toMatchObject({
      defaultLength: "220px",
      minLength: "200px",
    });
    // null resets defaultLength to the pipe's own axis default / no minLength.
    expect(resolvePipeTraits(doc, "reset")).toMatchObject({
      defaultLength: "fill",
      minLength: null,
    });
    const roundtrip = repair(JSON.parse(serialize(doc)) as unknown);
    expect(validate(roundtrip).errors).toEqual([]);
    expect(serialize(roundtrip)).toBe(serialize(doc));
  });

  test("set-pipe-default-length / set-pipe-min-length commands, inherit flag, validation", () => {
    const doc = lengthDoc();
    const withDefault = applyCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "defaultLength", value: "320px" }] });
    expect((withDefault.nodes.root as Pipe).defaultLength).toBe("320px");
    expect(applyCommand(withDefault, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "defaultLength", value: "320px" }] })).toBe(withDefault);
    const withMin = applyCommand(withDefault, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "minLength", value: "140px" }] });
    expect((withMin.nodes.root as Pipe).minLength).toBe("140px");
    // explicit null resets defaultLength to schema auto / minLength to none
    const resetDefault = applyCommand(withMin, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "defaultLength", value: null }] });
    expect((resetDefault.nodes.root as Pipe).defaultLength).toBeNull();
    expect(resolvePipeTraits(resetDefault, "root").defaultLength).toBe("50%");
    const resetMin = applyCommand(resetDefault, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "minLength", value: null }] });
    expect((resetMin.nodes.root as Pipe).minLength).toBeNull();
    // inherit flag deletes the explicit field entirely
    const cleared = applyCommand(withMin, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "defaultLength", inherit: true }] });
    expect((cleared.nodes.root as Pipe).defaultLength).toBeUndefined();
    const clearedMin = applyCommand(cleared, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "minLength", inherit: true }] });
    expect((clearedMin.nodes.root as Pipe).minLength).toBeUndefined();
    expect(applyCommand(clearedMin, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "minLength", inherit: true }] })).toBe(clearedMin);
    expect(validateCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "defaultLength", value: "bogus" }] })).toContain("defaultLength");
    expect(validateCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "minLength", value: "none" }] })).toContain("minLength");
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "minLength", inherit: true, value: null } as never],
      }),
    ).toContain("inherit");
  });

  test("defaultLength supplies omitted flow sizes and explicit sizes win; minLength/maxLength clamp hard", () => {
    const base = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          defaultLength: "200px",
          children: [
            { kind: "pane", id: "auto" },
            { kind: "pane", id: "explicit", size: 350 },
            { kind: "pane", id: "fit", size: "fit" },
          ],
        },
      }],
    });
    const geo = computeGeometry(base, { viewportWidth: 1000, viewportHeight: 600, padding: 0, gap: 10, headerSize: 20 });
    expect(geo.byId.get("auto")!.width).toBe(200);
    expect(geo.byId.get("explicit")!.width).toBe(350);

    const clamped = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          maxLength: "300px",
          minLength: "150px",
          children: [
            { kind: "pane", id: "small", size: 40 },
            { kind: "pane", id: "big", size: 900 },
            { kind: "pane", id: "mid", size: 250 },
          ],
        },
      }],
    });
    const cgeo = computeGeometry(clamped, { viewportWidth: 1400, viewportHeight: 600, padding: 0, gap: 10, headerSize: 20 });
    expect(cgeo.byId.get("small")!.width).toBe(150);
    expect(cgeo.byId.get("big")!.width).toBe(300);
    expect(cgeo.byId.get("mid")!.width).toBe(250);
  });
});


describe("all 16 inheritable pipe traits", () => {
  const customPriority: InputPriority = {
    shortcuts: ["host", "layout", "pane"],
    gestures: ["pane", "host", "layout"],
  };
  const overridePriority: InputPriority = {
    shortcuts: ["pane", "layout", "host"],
    gestures: ["layout", "host", "pane"],
  };
  function fullTraitDoc(): LayoutDoc {
    return createLayout({
      layers: [{
        id: "L",
        activePaneId: "a",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          resizeMode: "split",
          titleDoubleClick: "screen",
          singleTabsBar: true,
          doubleClickInterval: 320,
          longPressDuration: 750,
          dragOutPopout: "pip",
          dragBackend: "pointer",
          inputPriority: { shortcuts: [...customPriority.shortcuts], gestures: [...customPriority.gestures] },
          children: [
            { kind: "pipe", id: "inherit", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
            {
              kind: "pipe",
              id: "override",
              flowAxis: "y",
              resizeMode: "push",
              titleDoubleClick: "niri",
              singleTabsBar: false,
              doubleClickInterval: 250,
              longPressDuration: 600,
              dragOutPopout: "window",
              dragBackend: "native",
              inputPriority: { shortcuts: [...overridePriority.shortcuts], gestures: [...overridePriority.gestures] },
              children: [{ kind: "pane", id: "b" }],
            },
            {
              kind: "pipe",
              id: "reset",
              flowAxis: "y",
              resizeMode: null,
              titleDoubleClick: null,
              singleTabsBar: null,
              doubleClickInterval: null,
              longPressDuration: null,
              dragOutPopout: null,
              dragBackend: null,
              inputPriority: null,
              children: [{ kind: "pane", id: "c" }],
            },
          ],
        },
      }],
    });
  }

  test("all 16 resolve with inheritance, override and null reset", () => {
    const doc = fullTraitDoc();
    const root = resolvePipeTraits(doc, "root");
    expect(root).toMatchObject({
      resizeMode: "split",
      titleDoubleClick: "screen",
      singleTabsBar: true,
      doubleClickInterval: 320,
      longPressDuration: 750,
      dragOutPopout: "pip",
      dragBackend: "pointer",
      inputPriority: customPriority,
    });
    const inherited = resolvePipeTraits(doc, "inherit");
    expect(inherited).toMatchObject({
      resizeMode: "split",
      titleDoubleClick: "screen",
      singleTabsBar: true,
      doubleClickInterval: 320,
      longPressDuration: 750,
      dragOutPopout: "pip",
      dragBackend: "pointer",
      inputPriority: customPriority,
    });
    expect(resolvePipeTraits(doc, "override")).toMatchObject({
      resizeMode: "push",
      titleDoubleClick: "niri",
      singleTabsBar: false,
      doubleClickInterval: 250,
      longPressDuration: 600,
      dragOutPopout: "window",
      dragBackend: "native",
      inputPriority: overridePriority,
    });
    expect(resolvePipeTraits(doc, "reset")).toMatchObject({
      resizeMode: "push",
      titleDoubleClick: "niri",
      singleTabsBar: false,
      doubleClickInterval: 200,
      longPressDuration: 500,
      dragOutPopout: "auto",
      dragBackend: "auto",
      inputPriority: DEFAULT_INPUT_PRIORITY,
    });
    // Default active-root resolution helpers follow the active layer root.
    expect(resolveResizeMode(doc)).toBe("split");
    expect(resolveResizeMode(doc, "override")).toBe("push");
    expect(resolveTitleDoubleClick(doc)).toBe("screen");
    expect(resolveTitleDoubleClick(doc, "override")).toBe("niri");
    expect(resolveSingleTabsBar(doc)).toBe(true);
    expect(resolveSingleTabsBar(doc, "override")).toBe(false);
    expect(resolveDoubleClickInterval(doc)).toBe(320);
    expect(resolveDoubleClickInterval(doc, "reset")).toBe(200);
    expect(resolveLongPressDuration(doc)).toBe(750);
    expect(resolveLongPressDuration(doc, "reset")).toBe(500);
    expect(resolveDragOutPopout(doc)).toBe("pip");
    expect(resolveDragOutPopout(doc, "override")).toBe("window");
    expect(resolveDragBackend(doc)).toBe("pointer");
    expect(resolveDragBackend(doc, "override")).toBe("native");
    expect(resolveInputPriority(doc)).toEqual(customPriority);
    const priority = resolveInputPriority(doc);
    priority.shortcuts.reverse();
    expect(resolveInputPriority(doc)).toEqual(customPriority);
  });

  test("serializes traits on pipes, rejects top-level globals and repairs invalid values", () => {
    const doc = fullTraitDoc();
    expect(validate(doc).ok).toBe(true);
    const text = serialize(doc);
    expect(text).toContain('"resizeMode":"split"');
    expect(text).toContain('"titleDoubleClick":"screen"');
    expect(text).toContain('"singleTabsBar":true');
    expect(text).toContain('"doubleClickInterval":320');
    expect(text).toContain('"longPressDuration":750');
    expect(text).toContain('"dragOutPopout":"pip"');
    expect(text).toContain('"dragBackend":"pointer"');
    expect(text).toContain('"inputPriority"');
    expect(text).toContain('"resizeMode":null');
    const roundtrip = repair(JSON.parse(text) as unknown);
    expect(validate(roundtrip).ok).toBe(true);
    expect(serialize(roundtrip)).toBe(text);
    expect(resolvePipeTraits(roundtrip, "reset").dragBackend).toBe("auto");

    const raw = JSON.parse(text) as {
      nodes: Record<string, Record<string, unknown>>;
      dragBackend?: unknown;
    };
    raw.dragBackend = "pointer";
    expect(validate(raw).errors).toContain("dragBackend: unknown field");
    raw.nodes.root!.dragBackend = "touch";
    raw.nodes.root!.resizeMode = "stretch";
    raw.nodes.root!.doubleClickInterval = 0;
    const errors = validate(raw).errors.join("\n");
    expect(errors).toContain('nodes.root.dragBackend: expected "auto" | "pointer" | "native" | null');
    expect(errors).toContain('nodes.root.resizeMode: expected "push" | "split" | null');
    expect(errors).toContain("nodes.root.doubleClickInterval: expected a positive finite number or null");
    const dropped = repair(raw);
    expect((dropped.nodes.root as Pipe).dragBackend).toBeUndefined();
    expect((dropped.nodes.root as Pipe).resizeMode).toBeUndefined();
    expect((dropped.nodes.root as Pipe).doubleClickInterval).toBeUndefined();
    expect((repair(raw) as unknown as { dragBackend?: unknown }).dragBackend).toBeUndefined();
  });

  test("all 8 formerly-global commands target the active root pipe or an explicit pipeId", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{ kind: "pipe", id: "child", flowAxis: "y", children: [] }],
        },
      }],
    });
    expect(applyCommand(doc, { type: "setSingleTabsBar", enabled: false })).toBe(doc);
    const on = applyCommand(doc, { type: "setSingleTabsBar", enabled: true });
    expect((on.nodes.root as Pipe).singleTabsBar).toBe(true);
    expect(resolveSingleTabsBar(on)).toBe(true);
    expect(applyCommand(on, { type: "setSingleTabsBar", enabled: true })).toBe(on);
    expect(validateCommand(doc, {
      type: "setSingleTabsBar",
      enabled: "yes" as unknown as boolean,
    })).toContain("boolean");
    const off = applyCommand(on, { type: "setSingleTabsBar", enabled: false });
    expect((off.nodes.root as Pipe).singleTabsBar).toBeUndefined();
    expect(applyCommand(off, { type: "setSingleTabsBar", enabled: false })).toBe(off);

    const withDouble = applyCommand(doc, { type: "setDoubleClickInterval", interval: 320 });
    expect((withDouble.nodes.root as Pipe).doubleClickInterval).toBe(320);
    expect(resolveDoubleClickInterval(withDouble)).toBe(320);
    expect(applyCommand(withDouble, { type: "setDoubleClickInterval", interval: 320 })).toBe(withDouble);
    const resetDouble = applyCommand(withDouble, { type: "setDoubleClickInterval", interval: 200 });
    expect((resetDouble.nodes.root as Pipe).doubleClickInterval).toBeUndefined();
    const nestedDouble = applyCommand(resetDouble, {
      type: "setDoubleClickInterval",
      interval: 420,
      pipeId: "child",
    });
    expect((nestedDouble.nodes.child as Pipe).doubleClickInterval).toBe(420);
    expect(resolveDoubleClickInterval(nestedDouble)).toBe(200);
    expect(resolveDoubleClickInterval(nestedDouble, "child")).toBe(420);

    const withPress = applyCommand(doc, { type: "setLongPressDuration", duration: 750 });
    expect((withPress.nodes.root as Pipe).longPressDuration).toBe(750);
    expect(resolveLongPressDuration(withPress)).toBe(750);
    const resetPress = applyCommand(withPress, { type: "setLongPressDuration", duration: 500 });
    expect((resetPress.nodes.root as Pipe).longPressDuration).toBeUndefined();
    expect(validateCommand(doc, { type: "setDoubleClickInterval", interval: 0 })).toContain(
      "positive finite",
    );
    expect(validateCommand(doc, { type: "setLongPressDuration", duration: -5 })).toContain(
      "positive finite",
    );
    const timingRoundtrip = repair(JSON.parse(serialize(withPress)) as unknown);
    expect((timingRoundtrip.nodes.root as Pipe).longPressDuration).toBe(750);
    expect(resolveDoubleClickInterval(timingRoundtrip)).toBe(200);

    const pipMode = applyCommand(doc, { type: "setDragOutPopout", popout: "pip" });
    expect((pipMode.nodes.root as Pipe).dragOutPopout).toBe("pip");
    expect(resolveDragOutPopout(pipMode)).toBe("pip");
    expect(applyCommand(pipMode, { type: "setDragOutPopout", popout: "pip" })).toBe(pipMode);
    const windowMode = applyCommand(pipMode, { type: "setDragOutPopout", popout: "window" });
    expect(resolveDragOutPopout(windowMode)).toBe("window");
    const noPopout = applyCommand(windowMode, { type: "setDragOutPopout", popout: "none" });
    expect(resolveDragOutPopout(noPopout)).toBe("none");
    const resetPopout = applyCommand(noPopout, { type: "setDragOutPopout", popout: "auto" });
    expect((resetPopout.nodes.root as Pipe).dragOutPopout).toBeUndefined();
    expect(validateCommand(doc, { type: "setDragOutPopout", popout: "layer" as never })).toContain(
      'setDragOutPopout: popout must be "none" | "auto" | "pip" | "window" | "tab"',
    );

    const pointerMode = applyCommand(doc, { type: "setDragBackend", mode: "pointer" });
    expect(resolveDragBackend(pointerMode)).toBe("pointer");
    const nativeMode = applyCommand(doc, {
      type: "setDragBackend",
      mode: "native",
      pipeId: "child",
    });
    expect((nativeMode.nodes.child as Pipe).dragBackend).toBe("native");
    expect(resolveDragBackend(nativeMode)).toBe("auto");
    expect(resolveDragBackend(nativeMode, "child")).toBe("native");
    const resetBackend = applyCommand(nativeMode, {
      type: "setDragBackend",
      mode: "auto",
      pipeId: "child",
    });
    expect((resetBackend.nodes.child as Pipe).dragBackend).toBeUndefined();

    expect(
      applyCommand(doc, {
        type: "setInputPriority",
        inputPriority: DEFAULT_INPUT_PRIORITY,
      }),
    ).toBe(doc);
    const updated = applyCommand(doc, {
      type: "setInputPriority",
      inputPriority: {
        shortcuts: ["layout", "host", "pane"],
        gestures: ["pane", "layout", "host"],
      },
    });
    expect((updated.nodes.root as Pipe).inputPriority).toEqual({
      shortcuts: ["layout", "host", "pane"],
      gestures: ["pane", "layout", "host"],
    });
    const defaulted = applyCommand(updated, {
      type: "setInputPriority",
      inputPriority: DEFAULT_INPUT_PRIORITY,
    });
    expect((defaulted.nodes.root as Pipe).inputPriority).toBeUndefined();
    expect(validateCommand(doc, {
      type: "setInputPriority",
      inputPriority: { shortcuts: ["host", "host", "layout"], gestures: ["layout", "pane", "host"] } as never,
    })).toContain("setInputPriority");
  });

  test("setSingleTabsBar trait gates geometry strips on every pipe", () => {
    const base = createLayout({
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
            label: "Col",
            children: [
              { kind: "pane", id: "a" },
              { kind: "pane", id: "b" },
            ],
          }],
        },
      }],
    });
    const normal = computeGeometry(base, { scrollPadding: 0 });
    expect(normal.byId.get("root")!.stripHeight).toBeGreaterThan(0);
    expect(normal.byId.get("col")!.stripHeight).toBeGreaterThan(0);
    expect(resolvePipeTraits(base, "root").singleTabsBar).toBe(false);
    const single = applyCommand(base, { type: "setSingleTabsBar", enabled: true });
    const geo = computeGeometry(single, { scrollPadding: 0 });
    expect(geo.byId.get("root")!.stripHeight).toBeGreaterThan(0);
    expect(geo.byId.get("col")!.stripHeight).toBe(0);
    expect(pipeHasStrip(single.nodes.col as Pipe, false, true)).toBe(false);
    expect(pipeHasStrip(single.nodes.root as Pipe, true, true)).toBe(true);

    const verticalRoot = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "y",
          singleTabsBar: true,
          children: [{ kind: "pane", id: "a" }],
        },
      }],
    });
    expect(computeGeometry(verticalRoot).byId.get("root")!.stripHeight).toBeGreaterThan(0);
  });
});

describe("legacy globals are rejected at document level", () => {
  test("all 8 formerly-global fields are unknown on LayoutDoc and rejected on non-pipe nodes", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
      }],
    });
    for (const [key, value] of [
      ["resizeMode", "split"],
      ["titleDoubleClick", "web"],
      ["singleTabsBar", true],
      ["doubleClickInterval", 300],
      ["longPressDuration", 700],
      ["dragOutPopout", "pip"],
      ["dragBackend", "pointer"],
      ["inputPriority", "x"],
    ] as const) {
      expect(validate({ ...doc, [key]: value }).errors).toContain(`${key}: unknown field`);
      expect(key in (repair({ ...doc, [key]: value }) as unknown as Record<string, unknown>)).toBe(false);
    }
    const stackDoc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "stack",
          id: "s",
          items: [{ id: "i", node: { kind: "pipe", id: "rp", flowAxis: "x", children: [] } }],
        },
      }],
    });
    const raw = JSON.parse(serialize(stackDoc)) as { nodes: Record<string, Record<string, unknown>> };
    raw.nodes.s!.resizeMode = "split";
    expect(validate(raw).errors).toContain("nodes.s.resizeMode: resizeMode is a pipe trait");
  });

  test("setPipeTraits supports all new traits with value, null reset and inherit", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          resizeMode: "split",
          dragBackend: "pointer",
          children: [{ kind: "pipe", id: "child", flowAxis: "y", children: [] }],
        },
      }],
    });
    const inherited = applyCommand(doc, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "resizeMode", value: "push" }],
    });
    expect((inherited.nodes.child as Pipe).resizeMode).toBe("push");
    expect(resolveResizeMode(inherited, "child")).toBe("push");
    const reset = applyCommand(inherited, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "resizeMode", value: null }],
    });
    expect((reset.nodes.child as Pipe).resizeMode).toBeNull();
    expect(resolveResizeMode(reset, "child")).toBe("push");
    const cleaved = applyCommand(reset, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "resizeMode", inherit: true }],
    });
    expect((cleaved.nodes.child as Pipe).resizeMode).toBeUndefined();
    expect(resolveResizeMode(cleaved, "child")).toBe("split");
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "dragBackend", value: "touch" as never }],
      }),
    ).toContain("dragBackend");
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "inputPriority", value: { shortcuts: ["layout"], gestures: [] } as never }],
      }),
    ).toContain("inputPriority");
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "resizeMode", inherit: true }],
      }),
    ).toBeNull();
  });
});

describe("resetLayout and setPipeTraits", () => {
  test("resetLayout replaces the whole document and is undoable/redoable", () => {
    const base = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    const target = createLayout({
      inputPriority: { shortcuts: ["host", "layout", "pane"], gestures: ["pane", "host", "layout"] },
      layers: [{ id: "L2", root: { kind: "pipe", id: "root2", flowAxis: "y", label: "niri", children: [{ kind: "pane", id: "p1", title: "Reset pane" }] } }],
    });
    expect(validateCommand(base, { type: "resetLayout", doc: target })).toBeNull();
    expect(validateCommand(base, { type: "resetLayout", doc: { version: "bad" } as never })).toContain("resetLayout");
    expect(applyCommand(base, { type: "resetLayout", doc: base })).toBe(base);
    const reset = applyCommand(base, { type: "resetLayout", doc: target });
    expect(reset).toBe(target);
    expect(describeCommand({ type: "resetLayout", doc: target })).toBe("resetLayout");
    const history = createHistory(base);
    expect(history.apply({ type: "resetLayout", doc: target }, "reset")).toBe(true);
    expect(history.doc).toBe(target);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(base);
    expect(history.redo()).toBe(true);
    expect(history.doc).toBe(target);
  });

  test("setPipeTraits validates array/trait/inherit rules and applies multiple patches atomically", () => {
    const doc = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    expect(validateCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [] })).toBeNull();
    expect(
      validateCommand(doc, { type: "setPipeTraits", pipeId: "root", patches: [{ trait: "nope", value: 1 } as never] }),
    ).toContain("unknown trait");
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "label", inherit: true } as never],
      }),
    ).toContain("cannot inherit");
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "flow", value: "tabs" }, { trait: "flow", value: "scroll" }],
      }),
    ).toContain("duplicate trait");
    const next = applyCommand(doc, {
      type: "setPipeTraits",
      pipeId: "root",
      patches: [
        { trait: "label", value: "Work" },
        { trait: "color", value: "blue" },
        { trait: "gap", value: 12 },
      ],
    });
    expect(next.nodes.root).toMatchObject({ label: "Work", color: "blue", gap: 12 });
    expect(
      applyCommand(next, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "gap", inherit: true }],
      }).nodes.root,
    ).not.toHaveProperty("gap");
  });
});
