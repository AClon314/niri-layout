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
  resolveInputPriority,
  DEFAULT_INPUT_PRIORITY,
  isInputPriority,
  resolveLongPressDuration,
  resolveResizeMode,
  resolveSingleTabsBar,
  resolveTitleDoubleClick,
  serialize,
  validate,
  validateCommand,
  type LayoutDoc,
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
    expect(resolvePipeTraits(doc, "root")).toEqual({
      flow: "tabs",
      gap: 14,
      stripPosition: "top",
      maxLength: "100%",
      defaultLength: "50%",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "inherit")).toEqual({
      flow: "tabs",
      gap: 14,
      stripPosition: "top",
      maxLength: "100%",
      defaultLength: "fit",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "override")).toEqual({
      flow: "scroll",
      gap: 4,
      stripPosition: "left",
      maxLength: "100%",
      defaultLength: "fit",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "grand")).toEqual({
      flow: "scroll",
      gap: 4,
      stripPosition: "left",
      maxLength: "100%",
      defaultLength: "50%",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    expect(resolvePipeTraits(doc, "reset")).toEqual({
      flow: "scroll",
      gap: null,
      stripPosition: "bottom",
      maxLength: "100%",
      defaultLength: "fit",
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

  test("insert-pipe inherits parent traits by default; explicit values and set-pipe-meta gap work", () => {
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
      type: "insert-pipe",
      pipe: child,
      parentId: "root",
      panes: [{ kind: "pane", id: "b" }],
    });
    expect(resolvePipeTraits(inserted, "child")).toEqual({
      flow: "tabs",
      gap: 16,
      stripPosition: "top",
      maxLength: "100%",
      defaultLength: "fit",
      minLength: null,
      newPaneType: "shell",
      autoCloseEmpty: true,
    });
    const reset = applyCommand(inserted, { type: "set-pipe-traits", pipeId: "child", patches: [{ trait: "gap", value: null }] });
    expect(resolvePipeTraits(reset, "child").gap).toBeNull();
    expect((reset.nodes.child as Pipe).gap).toBeNull();
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "gap", value: -1 }] }),
    ).toBe("set-pipe-traits: gap must be a non-negative finite number, CSS length, or null");
    const withGap = applyCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "gap", value: 22 }] });
    expect(resolvePipeTraits(withGap, "root").gap).toBe(22);
    expect(applyCommand(withGap, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "gap", value: 22 }] })).toBe(withGap);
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
    const resetFlow = applyCommand(doc, { type: "set-pipe-traits", pipeId: "child", patches: [{ trait: "flow", value: null }] });
    expect((resetFlow.nodes.child as Pipe).flow).toBeNull();
    const parentTabs = applyCommand(resetFlow, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "flow", value: "tabs" }] });
    expect(resolvePipeTraits(parentTabs, "root").flow).toBe("tabs");
    expect(resolvePipeTraits(parentTabs, "child").flow).toBe("scroll");
    // Same for stripPosition / newPaneType explicit null resets.
    const resetStrip = applyCommand(doc, { type: "set-pipe-traits", pipeId: "child", patches: [{ trait: "stripPosition", value: null }] });
    expect((resetStrip.nodes.child as Pipe).stripPosition).toBeNull();
    const parentTop = applyCommand(resetStrip, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "stripPosition", value: "top" }] });
    expect(resolvePipeTraits(parentTop, "child").stripPosition).toBe("bottom");
    const resetType = applyCommand(doc, { type: "set-pipe-traits", pipeId: "child", patches: [{ trait: "newPaneType", value: null }] });
    expect((resetType.nodes.child as Pipe).newPaneType).toBeNull();
    const parentGraph = applyCommand(resetType, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "newPaneType", value: "graph" }] });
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
      "remove-pipe",
      "remove-pipe",
      "remove-pane",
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

  test("titleDoubleClick is a global document property, validated and serialized", () => {
    expect(resolveTitleDoubleClick(createLayout())).toBe("niri");
    const doc = createLayout({
      titleDoubleClick: "screen",
      layers: [
        { id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } },
      ],
    });
    expect(doc.titleDoubleClick).toBe("screen");
    expect(resolveTitleDoubleClick(doc)).toBe("screen");
    expect(serialize(doc)).toContain('"titleDoubleClick":"screen"');
    const raw = JSON.parse(serialize(doc)) as { titleDoubleClick?: unknown };
    raw.titleDoubleClick = "maximize";
    expect(validate(raw).errors).toContain('titleDoubleClick: expected "niri" | "web" | "screen"');
    expect(repair(raw).titleDoubleClick).toBeUndefined();
    const web = applyCommand(doc, { type: "set-title-double-click", mode: "web" });
    expect(web.titleDoubleClick).toBe("web");
    expect(applyCommand(web, { type: "set-title-double-click", mode: "web" })).toBe(web);
    const niri = applyCommand(web, { type: "set-title-double-click", mode: "niri" });
    expect(niri.titleDoubleClick).toBeUndefined();
    expect(applyCommand(niri, { type: "set-title-double-click", mode: "niri" })).toBe(niri);
    expect(
      validateCommand(doc, {
        type: "set-title-double-click",
        mode: "bogus" as unknown as "niri",
      }),
    ).toBe('set-title-double-click: mode must be "niri" | "web" | "screen"');
  });

  test("resizeMode is global on the document, not a pipe trait and not inherited", () => {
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
              {
                kind: "pipe",
                id: "col",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
            ],
          },
        },
      ],
    });
    expect(resolveResizeMode(doc)).toBe("split");
    expect(doc.resizeMode).toBe("split");
    expect("resizeMode" in resolvePipeTraits(doc, "root")).toBe(false);
    expect("resizeMode" in resolvePipeTraits(doc, "col")).toBe(false);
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
    expect(geo.byId.get("col")!.resizeMode).toBe("split");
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

  test("defaults: horizontal root defaultLength 50%, vertical auto fit, minLength null", () => {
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
    expect(resolvePipeTraits(vertical, "root").defaultLength).toBe("fit");
    expect(resolvePipeTraits(vertical, "col").defaultLength).toBe("fit");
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
    expect(resolvePipeTraits(doc, "inherit")).toMatchObject({
      defaultLength: "30%",
      minLength: "120px",
    });
    expect(resolvePipeTraits(doc, "override")).toMatchObject({
      defaultLength: "220px",
      minLength: "200px",
    });
    // null resets to auto default for the pipe's own axis / no minLength.
    expect(resolvePipeTraits(doc, "reset")).toMatchObject({
      defaultLength: "fit",
      minLength: null,
    });
    const roundtrip = repair(JSON.parse(serialize(doc)) as unknown);
    expect(validate(roundtrip).errors).toEqual([]);
    expect(serialize(roundtrip)).toBe(serialize(doc));
  });

  test("set-pipe-default-length / set-pipe-min-length commands, inherit flag, validation", () => {
    const doc = lengthDoc();
    const withDefault = applyCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "defaultLength", value: "320px" }] });
    expect((withDefault.nodes.root as Pipe).defaultLength).toBe("320px");
    expect(applyCommand(withDefault, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "defaultLength", value: "320px" }] })).toBe(withDefault);
    const withMin = applyCommand(withDefault, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "minLength", value: "140px" }] });
    expect((withMin.nodes.root as Pipe).minLength).toBe("140px");
    // explicit null resets defaultLength to schema auto / minLength to none
    const resetDefault = applyCommand(withMin, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "defaultLength", value: null }] });
    expect((resetDefault.nodes.root as Pipe).defaultLength).toBeNull();
    expect(resolvePipeTraits(resetDefault, "root").defaultLength).toBe("50%");
    const resetMin = applyCommand(resetDefault, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "minLength", value: null }] });
    expect((resetMin.nodes.root as Pipe).minLength).toBeNull();
    // inherit flag deletes the explicit field entirely
    const cleared = applyCommand(withMin, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "defaultLength", inherit: true }] });
    expect((cleared.nodes.root as Pipe).defaultLength).toBeUndefined();
    const clearedMin = applyCommand(cleared, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "minLength", inherit: true }] });
    expect((clearedMin.nodes.root as Pipe).minLength).toBeUndefined();
    expect(applyCommand(clearedMin, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "minLength", inherit: true }] })).toBe(clearedMin);
    expect(validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "defaultLength", value: "bogus" }] })).toContain("defaultLength");
    expect(validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "minLength", value: "none" }] })).toContain("minLength");
    expect(
      validateCommand(doc, {
        type: "set-pipe-traits",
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


describe("global single tabs bar", () => {
  function nestedStripsDoc() {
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
            label: "Col",
            children: [
              { kind: "pane", id: "a" },
              { kind: "pane", id: "b" },
            ],
          }],
        },
      }],
    });
  }

  test("default false; set-single-tabs-bar toggles, validates, serializes and repairs", () => {
    const doc = nestedStripsDoc();
    expect(doc.singleTabsBar).toBeUndefined();
    expect(resolveSingleTabsBar(doc)).toBe(false);
    const on = applyCommand(doc, { type: "set-single-tabs-bar", enabled: true });
    expect(on.singleTabsBar).toBe(true);
    expect(resolveSingleTabsBar(on)).toBe(true);
    expect(applyCommand(on, { type: "set-single-tabs-bar", enabled: true })).toBe(on);
    expect(validateCommand(doc, {
      type: "set-single-tabs-bar",
      enabled: "yes" as unknown as boolean,
    })).toContain("boolean");
    const roundtrip = repair(JSON.parse(serialize(on)) as unknown);
    expect(roundtrip.singleTabsBar).toBe(true);
    expect(resolveSingleTabsBar(roundtrip)).toBe(true);
    const off = applyCommand(on, { type: "set-single-tabs-bar", enabled: false });
    expect(off.singleTabsBar).toBeUndefined();
    expect(applyCommand(off, { type: "set-single-tabs-bar", enabled: false })).toBe(off);
    expect(
      validate({
        version: "0.1.0",
        layers: [{ id: "L", rootId: "root", activePaneId: null }],
        nodes: {
          root: { kind: "pipe", id: "root", flowAxis: "x", label: "niri", children: ["col"] },
          col: { kind: "pipe", id: "col", flowAxis: "y", label: "Col", children: [], singleTabsBar: true } as never,
        },
        activeLayerId: "L",
      }).errors.join("\n"),
    ).toContain("nodes.col.singleTabsBar: singleTabsBar is a global document property");
  });

  test("geometry hides nested strips and keeps one root strip (including vertical roots)", () => {
    const doc = nestedStripsDoc();
    const normal = computeGeometry(doc, { scrollPadding: 0 });
    expect(normal.byId.get("root")!.stripHeight).toBeGreaterThan(0);
    expect(normal.byId.get("col")!.stripHeight).toBeGreaterThan(0);
    const single = { ...doc, singleTabsBar: true };
    const geo = computeGeometry(single, { scrollPadding: 0 });
    expect(geo.byId.get("root")!.stripHeight).toBeGreaterThan(0);
    expect(geo.byId.get("col")!.stripHeight).toBe(0);
    expect(pipeHasStrip(doc.nodes.col as Pipe, false, true)).toBe(false);
    expect(pipeHasStrip(doc.nodes.root as Pipe, true, true)).toBe(true);

    const verticalRoot = createLayout({
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
      }],
    });
    expect(computeGeometry(verticalRoot).byId.get("root")!.stripHeight).toBe(0);
    const verticalSingle = computeGeometry({ ...verticalRoot, singleTabsBar: true });
    expect(verticalSingle.byId.get("root")!.stripHeight).toBeGreaterThan(0);
  });
});


describe("global timing fields", () => {
  test("defaults and commands for doubleClickInterval / longPressDuration", () => {
    const doc = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    expect(resolveDoubleClickInterval(doc)).toBe(200);
    expect(resolveLongPressDuration(doc)).toBe(500);
    const withDouble = applyCommand(doc, { type: "set-double-click-interval", interval: 320 });
    expect(withDouble.doubleClickInterval).toBe(320);
    expect(resolveDoubleClickInterval(withDouble)).toBe(320);
    expect(applyCommand(withDouble, { type: "set-double-click-interval", interval: 320 })).toBe(withDouble);
    const resetDouble = applyCommand(withDouble, { type: "set-double-click-interval", interval: 200 });
    expect(resetDouble.doubleClickInterval).toBeUndefined();
    expect(resolveDoubleClickInterval(resetDouble)).toBe(200);

    const withPress = applyCommand(doc, { type: "set-long-press-duration", duration: 750 });
    expect(withPress.longPressDuration).toBe(750);
    expect(resolveLongPressDuration(withPress)).toBe(750);
    const resetPress = applyCommand(withPress, { type: "set-long-press-duration", duration: 500 });
    expect(resetPress.longPressDuration).toBeUndefined();
    expect(validateCommand(doc, { type: "set-double-click-interval", interval: 0 })).toContain(
      "positive finite",
    );
    expect(validateCommand(doc, { type: "set-long-press-duration", duration: -5 })).toContain(
      "positive finite",
    );
    const roundtrip = repair(JSON.parse(serialize(withPress)) as unknown);
    expect(roundtrip.longPressDuration).toBe(750);
    expect(resolveDoubleClickInterval(roundtrip)).toBe(200);
    expect(
      validate({
        version: "0.1.0",
        layers: [{ id: "L", rootId: "root", activePaneId: null }],
        nodes: {
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [],
            longPressDuration: 200,
          } as never,
        },
        activeLayerId: "L",
      }).errors.join("\n"),
    ).toContain("nodes.root.longPressDuration: longPressDuration is a global document property");
  });
});

describe("global drag-out popout and tagged trait patches", () => {
  test("dragOutPopout is global, defaults to auto, validates, serializes and repairs", () => {
    const doc = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    expect(doc.dragOutPopout).toBeUndefined();
    expect(resolveDragOutPopout(doc)).toBe("auto");
    expect(serialize(doc)).not.toContain("dragOutPopout");
    const pipMode = applyCommand(doc, { type: "set-drag-out-popout", popout: "pip" });
    expect(pipMode.dragOutPopout).toBe("pip");
    expect(resolveDragOutPopout(pipMode)).toBe("pip");
    expect(applyCommand(pipMode, { type: "set-drag-out-popout", popout: "pip" })).toBe(pipMode);
    const windowMode = applyCommand(pipMode, { type: "set-drag-out-popout", popout: "window" });
    expect(windowMode.dragOutPopout).toBe("window");
    expect(resolveDragOutPopout(windowMode)).toBe("window");
    expect(applyCommand(windowMode, { type: "set-drag-out-popout", popout: "window" })).toBe(windowMode);
    const noPopout = applyCommand(windowMode, { type: "set-drag-out-popout", popout: "none" });
    expect(noPopout.dragOutPopout).toBe("none");
    expect(resolveDragOutPopout(noPopout)).toBe("none");
    const reset = applyCommand(noPopout, { type: "set-drag-out-popout", popout: "auto" });
    expect(reset.dragOutPopout).toBeUndefined();
    expect(reset).toEqual(doc);
    expect(applyCommand(reset, { type: "set-drag-out-popout", popout: "auto" })).toBe(reset);
    const roundtripPip = repair(JSON.parse(serialize(pipMode)) as unknown);
    expect(roundtripPip.dragOutPopout).toBe("pip");
    const roundtrip = repair(JSON.parse(serialize(windowMode)) as unknown);
    expect(roundtrip.dragOutPopout).toBe("window");
    const roundtripNone = repair(JSON.parse(serialize(noPopout)) as unknown);
    expect(roundtripNone.dragOutPopout).toBe("none");
    expect(validate({ ...doc, dragOutPopout: "auto" }).errors).toEqual([]);
    expect(serialize({ ...doc, dragOutPopout: "auto" })).not.toContain("dragOutPopout");
    expect(validate({ ...doc, dragOutPopout: "bogus" }).errors).toContain(
      'dragOutPopout: expected "none" | "auto" | "pip" | "window" | "tab"',
    );
    // Removed legacy "layer" mode is rejected and repaired away.
    expect(validateCommand(doc, { type: "set-drag-out-popout", popout: "layer" as never })).toContain(
      'set-drag-out-popout: popout must be "none" | "auto" | "pip" | "window" | "tab"',
    );
    expect(validate({ ...doc, dragOutPopout: "layer" as never }).errors).toContain(
      'dragOutPopout: expected "none" | "auto" | "pip" | "window" | "tab"',
    );
    expect(repair({ ...doc, dragOutPopout: "layer" as never }).dragOutPopout).toBeUndefined();
    expect(
      validate({
        ...doc,
        nodes: {
          ...doc.nodes,
          root: { ...doc.nodes.root!, dragOutPopout: "window" } as never,
        },
      }).errors,
    ).toContain("nodes.root.dragOutPopout: dragOutPopout is a global document property");
  });

  test("inputPriority is a global ordered routing list per shortcuts/gestures", () => {
    const doc = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    expect(doc.inputPriority).toBeUndefined();
    expect(resolveInputPriority(doc)).toEqual(DEFAULT_INPUT_PRIORITY);
    expect(serialize(doc)).not.toContain("inputPriority");
    const custom = createLayout({
      inputPriority: { shortcuts: ["host", "layout", "pane"], gestures: ["pane", "host", "layout"] },
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }],
    });
    expect(isInputPriority(custom.inputPriority)).toBe(true);
    expect(resolveInputPriority(custom)).toEqual({
      shortcuts: ["host", "layout", "pane"],
      gestures: ["pane", "host", "layout"],
    });
    const roundtrip = repair(JSON.parse(serialize(custom)) as unknown);
    expect(roundtrip.inputPriority).toEqual(custom.inputPriority);
    expect(applyCommand(doc, { type: "set-input-priority", inputPriority: { shortcuts: ["layout", "pane", "host"], gestures: ["layout", "pane", "host"] } })).toBe(doc);
    const updated = applyCommand(doc, { type: "set-input-priority", inputPriority: { shortcuts: ["layout", "host", "pane"], gestures: ["pane", "layout", "host"] } });
    expect(updated.inputPriority).toEqual({ shortcuts: ["layout", "host", "pane"], gestures: ["pane", "layout", "host"] });
    const defaulted = applyCommand(updated, { type: "set-input-priority", inputPriority: DEFAULT_INPUT_PRIORITY });
    expect(defaulted.inputPriority).toBeUndefined();
    expect(defaulted).toEqual(doc);
    expect(validateCommand(doc, { type: "set-input-priority", inputPriority: { shortcuts: ["host", "host", "layout"], gestures: ["layout", "pane", "host"] } as never })).toContain("set-input-priority");
    expect(validate({ ...doc, inputPriority: { shortcuts: ["layout", "host", "pane"], gestures: ["pane", "layout"] } }).errors).toContain(
      'inputPriority: expected { shortcuts, gestures } orders of "layout" | "host" | "pane"',
    );
    expect(
      validate({
        ...doc,
        nodes: { ...doc.nodes, root: { ...doc.nodes.root!, inputPriority: DEFAULT_INPUT_PRIORITY } as never },
      }).errors,
    ).toContain("nodes.root.inputPriority: inputPriority is a global document property");
  });

  test("reset-layout replaces the whole document and is undoable/redoable", () => {
    const base = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    const target = createLayout({
      inputPriority: { shortcuts: ["host", "layout", "pane"], gestures: ["pane", "host", "layout"] },
      layers: [{ id: "L2", root: { kind: "pipe", id: "root2", flowAxis: "y", label: "niri", children: [{ kind: "pane", id: "p1", title: "Reset pane" }] } }],
    });
    expect(validateCommand(base, { type: "reset-layout", doc: target })).toBeNull();
    expect(validateCommand(base, { type: "reset-layout", doc: { version: "bad" } as never })).toContain("reset-layout");
    expect(applyCommand(base, { type: "reset-layout", doc: base })).toBe(base);
    const reset = applyCommand(base, { type: "reset-layout", doc: target });
    expect(reset).toBe(target);
    expect(describeCommand({ type: "reset-layout", doc: target })).toBe("reset-layout");
    const history = createHistory(base);
    expect(history.apply({ type: "reset-layout", doc: target }, "reset")).toBe(true);
    expect(history.doc).toBe(target);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(base);
    expect(history.redo()).toBe(true);
    expect(history.doc).toBe(target);
  });

  test("set-pipe-traits validates array/trait/inherit rules and applies multiple patches atomically", () => {
    const doc = createLayout({ layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }] });
    expect(validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [] })).toBeNull();
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "nope", value: 1 } as never] }),
    ).toContain("unknown trait");
    expect(
      validateCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "root",
        patches: [{ trait: "label", inherit: true } as never],
      }),
    ).toContain("cannot inherit");
    expect(
      validateCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "root",
        patches: [{ trait: "flow", value: "tabs" }, { trait: "flow", value: "scroll" }],
      }),
    ).toContain("duplicate trait");
    const next = applyCommand(doc, {
      type: "set-pipe-traits",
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
        type: "set-pipe-traits",
        pipeId: "root",
        patches: [{ trait: "gap", inherit: true }],
      }).nodes.root,
    ).not.toHaveProperty("gap");
  });
});
