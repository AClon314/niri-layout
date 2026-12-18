import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  computeGeometry,
  createLayout,
  resolveMaxLengthPx,
  resolvePipeTraits,
  serialize,
  deserialize,
  validate,
  validateCommand,
  type LayoutDoc,
  type Pipe,
} from "../src/index.ts";

const OPTIONS = {
  viewportWidth: 800,
  viewportHeight: 600,
  headerSize: 20,
  gap: 0,
  padding: 0,
  scrollPadding: 0,
  minPipeSize: 0,
  minPaneWidth: 0,
  minPaneHeight: 0,
  maxPipeSize: 9999,
  defaultPipeSize: 100,
  defaultPaneExtent: 100,
};

function docWith(maxLength: string | null | undefined, childSize: number | "fit" = 2000): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "layer1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          ...(maxLength !== undefined ? { maxLength } : {}),
          children: [
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              label: "Column",
              size: childSize,
              children: [{ kind: "pane", id: "a", title: "A" }],
            },
          ],
        },
      },
    ],
    activeLayerId: "layer1",
  });
}

describe("max-length inherited trait", () => {
  test("defaults to 100%, inherits, overrides, and uses null for unlimited", () => {
    const doc = createLayout({
      layers: [
        {
          id: "layer1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            maxLength: "100vw",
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
                maxLength: null,
                children: [{ kind: "pane", id: "b" }],
              },
              {
                kind: "pipe",
                id: "reset",
                flowAxis: "y",
                maxLength: "100%",
                children: [{ kind: "pane", id: "c" }],
              },
            ],
          },
        },
      ],
    });
    expect(resolvePipeTraits(doc, "root").maxLength).toBe("100vw");
    expect(resolvePipeTraits(doc, "inherit").maxLength).toBe("100vw");
    expect(resolvePipeTraits(doc, "override").maxLength).toBeNull();
    expect(resolvePipeTraits(doc, "reset").maxLength).toBe("100%");
    expect(computeGeometry(doc, OPTIONS).byId.get("root")?.maxLength).toBe("100vw");
  });

  test("resolves CSS lengths and null as unlimited", () => {
    expect(resolveMaxLengthPx("100%", 360, OPTIONS)).toBe(360);
    expect(resolveMaxLengthPx("50%", 360, OPTIONS)).toBe(180);
    expect(resolveMaxLengthPx("100vw", 360, OPTIONS)).toBe(800);
    expect(resolveMaxLengthPx("50vh", 360, OPTIONS)).toBe(300);
    expect(resolveMaxLengthPx("320px", 360, OPTIONS)).toBe(320);
    expect(
      resolveMaxLengthPx("100cqmin", 360, OPTIONS, { width: 800, height: 600 }),
    ).toBe(600);
    expect(
      resolveMaxLengthPx("100cqmax", 360, OPTIONS, { width: 800, height: 600 }),
    ).toBe(800);
    expect(resolveMaxLengthPx("50cqmin", 360, OPTIONS, { width: 500, height: 300 })).toBe(150);
    expect(resolveMaxLengthPx(null, 360, OPTIONS)).toBe(Number.POSITIVE_INFINITY);
    expect(resolveMaxLengthPx(undefined, 360, OPTIONS)).toBe(360);
  });

  test("geometry caps children at max-length by default and null removes the cap", () => {
    const defaultGeo = computeGeometry(docWith(undefined, 2000), OPTIONS);
    const col = defaultGeo.byId.get("col")!;
    expect(col.width).toBe(800); // 100% of the root's visible content length

    const padded = computeGeometry(docWith(undefined, 2000), {
      ...OPTIONS,
      scrollPadding: 4,
    });
    // scrollPadding insets the track on both sides: 100% is the inner content
    // length (800 - 8) and never makes the parent overflow/scroll.
    expect(padded.byId.get("col")!.width).toBe(792);
    expect(padded.byId.get("root")!.overflowX).toBe(false);

    const explicit = computeGeometry(docWith("50%", 2000), OPTIONS);
    expect(explicit.byId.get("col")!.width).toBe(400);

    const viewport = computeGeometry(docWith("100vw", 2000), { ...OPTIONS, viewportWidth: 500 });
    expect(viewport.byId.get("col")!.width).toBe(500);

    const unlimited = computeGeometry(docWith(null, 2000), OPTIONS);
    expect(unlimited.byId.get("col")!.width).toBe(2000);

    // Container units resolve against the parent visible box (800×580 after
    // the root strip): cqmin caps by height, cqmax by width.
    expect(computeGeometry(docWith("100cqmin", 2000), OPTIONS).byId.get("col")!.width).toBe(580);
    expect(computeGeometry(docWith("100cqmax", 2000), OPTIONS).byId.get("col")!.width).toBe(800);
  });

  test("percentage is relative to each parent's current inner length", () => {
    const doc = createLayout({
      layers: [
        {
          id: "layer1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "col",
                flowAxis: "y",
                label: "Column",
                size: 300,
                children: [
                  { kind: "pane", id: "short", size: 100 },
                  { kind: "pane", id: "tall", size: 900 },
                ],
              },
            ],
          },
        },
      ],
    });
    const geo = computeGeometry(doc, { ...OPTIONS, viewportHeight: 400 });
    const col = geo.byId.get("col")!;
    // The root strip (20) and the column's own strip (20) leave 360px visible.
    expect(col.inner.height).toBe(360);
    expect(geo.byId.get("short")!.height).toBe(100);
    expect(geo.byId.get("tall")!.height).toBe(360);
  });

  test("set-pipe-max-length validates, applies, resets and serializes", () => {
    const doc = docWith(undefined);
    expect(applyCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "100%" }] })).toBe(doc);
    expect(validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "" }] })).toContain(
      "CSS length",
    );
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "12em" }] }),
    ).toContain("CSS length");
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "none" as never }] }),
    ).toContain("CSS length");
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "100cqmin" }] }),
    ).toBeNull();
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "100cqmax" }] }),
    ).toBeNull();
    const unlimited = applyCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: null }] });
    expect((unlimited.nodes.root as Pipe).maxLength).toBeNull();
    expect(resolvePipeTraits(unlimited, "root").maxLength).toBeNull();
    expect(
      applyCommand(unlimited, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: null }] }),
    ).toBe(unlimited);
    const reset = applyCommand(unlimited, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "maxLength", value: "100%" }] });
    expect((reset.nodes.root as Pipe).maxLength).toBe("100%");
    expect(resolvePipeTraits(reset, "root").maxLength).toBe("100%");
    const { doc: roundtrip, errors } = deserialize(serialize(unlimited));
    expect(errors).toEqual([]);
    expect((roundtrip.nodes.root as Pipe).maxLength).toBeNull();
    expect(validate(roundtrip).ok).toBe(true);
    expect(
      validate({
        version: "0.1.0",
        layers: [{ id: "l", rootId: "r", activePaneId: null }],
        nodes: { r: { kind: "pipe", id: "r", flowAxis: "x", label: "niri", children: [], maxLength: "bad" } },
        activeLayerId: "l",
      }).ok,
    ).toBe(false);
    expect(
      validate({
        version: "0.1.0",
        layers: [{ id: "l", rootId: "r", activePaneId: null }],
        nodes: { r: { kind: "pipe", id: "r", flowAxis: "x", label: "niri", children: [], maxLength: "none" } },
        activeLayerId: "l",
      }).ok,
    ).toBe(false);
  });
});
