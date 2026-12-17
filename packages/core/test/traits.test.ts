import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  computeGeometry,
  createLayout,
  deserialize,
  repair,
  resolvePipeTraits,
  resolveResizeMode,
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
    });
    expect(resolvePipeTraits(doc, "inherit")).toEqual({
      flow: "tabs",
      gap: 14,
      stripPosition: "top",
      maxLength: "100%",
    });
    expect(resolvePipeTraits(doc, "override")).toEqual({
      flow: "scroll",
      gap: 4,
      stripPosition: "left",
      maxLength: "100%",
    });
    expect(resolvePipeTraits(doc, "grand")).toEqual({
      flow: "scroll",
      gap: 4,
      stripPosition: "left",
      maxLength: "100%",
    });
    expect(resolvePipeTraits(doc, "reset")).toEqual({
      flow: "scroll",
      gap: null,
      stripPosition: "bottom",
      maxLength: "100%",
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
    expect(root.resizeMode).toBe("extend");
    expect(root.gap).toBe(14);
    expect(root.stripPosition).toBe("top");
    const inherit = geo.byId.get("inherit")!;
    expect(inherit.flowMode).toBe("tabs");
    expect(inherit.resizeMode).toBe("extend");
    expect(inherit.gap).toBe(14);
    expect(inherit.stripPosition).toBe("top");
    const override = geo.byId.get("override")!;
    expect(override.flowMode).toBe("scroll");
    expect(override.resizeMode).toBe("extend");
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
    expect(geo.byId.get("col")!.children[1]!.y - (geo.byId.get("col")!.children[0]!.y + geo.byId.get("col")!.children[0]!.height)).toBe(2);
    expect(geo.byId.get("fallback")!.children[1]!.y - (geo.byId.get("fallback")!.children[0]!.y + geo.byId.get("fallback")!.children[0]!.height)).toBe(7);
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
    });
    const reset = applyCommand(inserted, {
      type: "set-pipe-meta",
      pipeId: "child",
      gap: null,
    });
    expect(resolvePipeTraits(reset, "child").gap).toBeNull();
    expect((reset.nodes.child as Pipe).gap).toBeNull();
    expect(
      validateCommand(doc, { type: "set-pipe-meta", pipeId: "root", gap: -1 }),
    ).toBe("set-pipe-meta: gap must be a non-negative finite number or null");
    const withGap = applyCommand(doc, { type: "set-pipe-meta", pipeId: "root", gap: 22 });
    expect(resolvePipeTraits(withGap, "root").gap).toBe(22);
    expect(applyCommand(withGap, { type: "set-pipe-meta", pipeId: "root", gap: 22 })).toBe(withGap);
  });

  test("resizeMode is global on the document, not a pipe trait and not inherited", () => {
    const doc = createLayout({
      resizeMode: "resize",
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
    expect(resolveResizeMode(doc)).toBe("resize");
    expect(doc.resizeMode).toBe("resize");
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
    expect(geo.byId.get("root")!.resizeMode).toBe("resize");
    expect(geo.byId.get("col")!.resizeMode).toBe("resize");
    expect(resolveResizeMode(createLayout())).toBe("extend");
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
