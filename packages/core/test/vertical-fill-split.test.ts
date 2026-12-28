import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  DEFAULT_FILL_MIN_LENGTH,
  PIPE_TRAIT_KEYS,
  applyCommand,
  computeGeometry,
  createHistory,
  createLayout,
  defaultLengthForAxis,
  defaultPipeTraits,
  estimateFillVisibleCount,
  isHiddenCommand,
  parseBranchPayload,
  repair,
  resolveInheritedDefaultLength,
  resolveInheritedFillMinLength,
  resolvePipeTraits,
  serialize,
  serializeBranch,
  validate,
  validateBranchPayload,
  validateCommand,
  type LayoutDoc,
  type LayoutOptions,
  type Pipe,
} from "../src/index.ts";

const VERTICAL_OPTIONS: Partial<LayoutOptions> = {
  viewportWidth: 600,
  viewportHeight: 900,
  padding: 0,
  gap: 8,
  headerSize: 0,
  minPaneWidth: 0,
  minPaneHeight: 0,
  minPipeSize: 0,
  maxPipeSize: 100000,
  defaultPaneExtent: 0,
  defaultPipeSize: 0,
};

function verticalDoc(
  count: number,
  options: {
    fillMinLength?: string | null;
    gap?: number;
    sizes?: Array<number | "fill" | "fit" | undefined>;
  } = {},
): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "y",
          stripPosition: "left",
          ...(options.gap !== undefined ? { gap: options.gap } : {}),
          ...(options.fillMinLength !== undefined
            ? { fillMinLength: options.fillMinLength }
            : {}),
          children: Array.from({ length: count }, (_, index) => {
            const size = options.sizes?.[index];
            return {
              kind: "pane" as const,
              id: `p${index}`,
              ...(size !== undefined ? { size } : {}),
            };
          }),
        },
      },
    ],
  });
}

function paneHeights(doc: LayoutDoc, options: Partial<LayoutOptions> = VERTICAL_OPTIONS) {
  const geometry = computeGeometry(doc, options);
  const root = geometry.byId.get("root")!;
  return {
    root,
    geometry,
    heights: root.childIds.map((id) => geometry.byId.get(id)!.height),
  };
}

describe("fillMinLength 17th inherited pipe trait", () => {
  test("defaults and axis defaults: x 50% / y fill, fillMinLength 33%", () => {
    expect(PIPE_TRAIT_KEYS).toHaveLength(17);
    expect(PIPE_TRAIT_KEYS).toContain("fillMinLength");
    expect(DEFAULT_FILL_MIN_LENGTH).toBe("33%");
    expect(defaultLengthForAxis("x")).toBe("50%");
    expect(defaultLengthForAxis("y")).toBe("fill");
    expect(defaultPipeTraits().defaultLength).toBe("50%");
    expect(defaultPipeTraits().fillMinLength).toBe("33%");
    expect(defaultPipeTraits("x").defaultLength).toBe("50%");
    expect(defaultPipeTraits("y").defaultLength).toBe("fill");
    expect(defaultPipeTraits("y").fillMinLength).toBe("33%");

    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "a" }],
          },
        },
      ],
    });
    expect(resolvePipeTraits(doc, "root").defaultLength).toBe("fill");
    expect(resolvePipeTraits(doc, "root").fillMinLength).toBe("33%");
  });

  test("defaultLength and fillMinLength inherit only from same-axis ancestors", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "rootX",
            flowAxis: "x",
            defaultLength: "40%",
            fillMinLength: "25%",
            children: [
              {
                kind: "pipe",
                id: "colY",
                flowAxis: "y",
                defaultLength: "30%",
                fillMinLength: "20%",
                children: [
                  {
                    kind: "pipe",
                    id: "rowX",
                    flowAxis: "x",
                    children: [
                      {
                        kind: "pipe",
                        id: "innerY",
                        flowAxis: "y",
                        children: [{ kind: "pane", id: "p" }],
                      },
                    ],
                  },
                  {
                    kind: "pipe",
                    id: "colY2",
                    flowAxis: "y",
                    children: [{ kind: "pane", id: "q" }],
                  },
                ],
              },
              {
                kind: "pipe",
                id: "colY3",
                flowAxis: "y",
                children: [{ kind: "pane", id: "r" }],
              },
            ],
          },
        },
      ],
    });
    expect(resolvePipeTraits(doc, "rootX")).toMatchObject({
      defaultLength: "40%",
      fillMinLength: "25%",
    });
    // y child of x root: x values do not leak across axis.
    expect(resolvePipeTraits(doc, "colY")).toMatchObject({
      defaultLength: "30%",
      fillMinLength: "20%",
    });
    expect(resolvePipeTraits(doc, "colY3")).toMatchObject({
      defaultLength: "fill",
      fillMinLength: "33%",
    });
    expect(resolveInheritedDefaultLength(doc, "colY3")).toBe("fill");
    expect(resolveInheritedFillMinLength(doc, "colY3")).toBe("33%");
    // x row under y column still inherits the x root's values, skipping y.
    expect(resolvePipeTraits(doc, "rowX")).toMatchObject({
      defaultLength: "40%",
      fillMinLength: "25%",
    });
    expect(resolveInheritedDefaultLength(doc, "rowX")).toBe("40%");
    expect(resolveInheritedFillMinLength(doc, "rowX")).toBe("25%");
    // y inner under x row inherits y column's values, skipping x.
    expect(resolvePipeTraits(doc, "innerY")).toMatchObject({
      defaultLength: "30%",
      fillMinLength: "20%",
    });
    expect(resolvePipeTraits(doc, "colY2")).toMatchObject({
      defaultLength: "30%",
      fillMinLength: "20%",
    });
  });

  test("explicit null fillMinLength = no soft floor and stops inheritance; null defaultLength resets axis default", () => {
    const base = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            fillMinLength: null,
            children: [
              {
                kind: "pipe",
                id: "child",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
              {
                kind: "pipe",
                id: "reset",
                flowAxis: "y",
                defaultLength: null,
                children: [{ kind: "pane", id: "b" }],
              },
            ],
          },
        },
      ],
    });
    expect(resolvePipeTraits(base, "root").fillMinLength).toBeNull();
    expect(resolvePipeTraits(base, "child").fillMinLength).toBeNull();
    expect(resolveInheritedFillMinLength(base, "child")).toBeNull();
    expect(resolvePipeTraits(base, "reset").defaultLength).toBe("fill");

    const withDefault = applyCommand(base, {
      type: "setPipeTraits",
      pipeId: "root",
      patches: [{ trait: "defaultLength", value: "30%" }],
    });
    expect(resolveInheritedDefaultLength(withDefault, "child")).toBe("30%");
    const childExplicitNull = applyCommand(withDefault, {
      type: "setPipeTraits",
      pipeId: "child",
      patches: [{ trait: "defaultLength", value: null }],
    });
    expect((childExplicitNull.nodes.child as Pipe).defaultLength).toBeNull();
    expect(resolvePipeTraits(childExplicitNull, "child").defaultLength).toBe("fill");
  });

  test("setPipeTraits, validation, repair, serialize and branch round-trips include fillMinLength", () => {
    const doc = verticalDoc(2);
    const withValue = applyCommand(doc, {
      type: "setPipeTraits",
      pipeId: "root",
      patches: [{ trait: "fillMinLength", value: "180px" }],
    });
    expect((withValue.nodes.root as Pipe).fillMinLength).toBe("180px");
    expect(resolvePipeTraits(withValue, "root").fillMinLength).toBe("180px");
    expect(
      applyCommand(withValue, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "fillMinLength", value: "180px" }],
      }),
    ).toBe(withValue);
    const withNull = applyCommand(withValue, {
      type: "setPipeTraits",
      pipeId: "root",
      patches: [{ trait: "fillMinLength", value: null }],
    });
    expect((withNull.nodes.root as Pipe).fillMinLength).toBeNull();
    const inherited = applyCommand(withNull, {
      type: "setPipeTraits",
      pipeId: "root",
      patches: [{ trait: "fillMinLength", inherit: true }],
    });
    expect((inherited.nodes.root as Pipe).fillMinLength).toBeUndefined();
    expect(
      applyCommand(inherited, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "fillMinLength", inherit: true }],
      }),
    ).toBe(inherited);
    expect(
      validateCommand(doc, {
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "fillMinLength", value: "bogus" }],
      }),
    ).toContain("fillMinLength");

    const text = serialize(withValue);
    expect(text).toContain('"fillMinLength":"180px"');
    const repaired = repair(JSON.parse(text) as unknown);
    expect(validate(repaired).errors).toEqual([]);
    expect(serialize(repaired)).toBe(text);

    const broken = JSON.parse(text) as { nodes: Record<string, Record<string, unknown>> };
    broken.nodes.root!.fillMinLength = "nope";
    expect(validate(broken).errors.join("\n")).toContain("fillMinLength");
    expect((repair(broken).nodes.root as Pipe).fillMinLength).toBeUndefined();

    const branch = serializeBranch(withValue, "root")!;
    expect((branch.nodes.root as Pipe).fillMinLength).toBe("180px");
    const parsed = parseBranchPayload(JSON.stringify(branch));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect((parsed.payload.nodes.root as Pipe).fillMinLength).toBe("180px");
    const badBranch = JSON.parse(JSON.stringify(branch)) as {
      nodes: Record<string, Record<string, unknown>>;
    };
    badBranch.nodes.root!.fillMinLength = "bad";
    expect(validateBranchPayload(badBranch).ok).toBe(false);
  });
});

describe("vertical fill split geometry (Plan 2 Revised)", () => {
  test("3 panes split equally without overflow; a 4th freezes the first 3 heights and scrolls", () => {
    const three = paneHeights(verticalDoc(3));
    const share = (900 - 2 * 8) / 3;
    expect(three.heights).toEqual([share, share, share]);
    expect(three.root.overflowY).toBe(false);
    expect(three.root.contentHeight).toBeCloseTo(900, 6);
    expect(three.root.fillMinLength).toBe("33%");

    const four = paneHeights(verticalDoc(4));
    expect(four.heights[0]).toBeCloseTo(three.heights[0]!, 9);
    expect(four.heights[1]).toBeCloseTo(three.heights[1]!, 9);
    expect(four.heights[2]).toBeCloseTo(three.heights[2]!, 9);
    expect(four.heights[3]).toBeCloseTo(share, 9);
    expect(four.root.overflowY).toBe(true);
    expect(four.root.contentHeight).toBeCloseTo(4 * share + 3 * 8, 6);

    const five = paneHeights(verticalDoc(5));
    expect(five.heights.slice(0, 3).every((height) => Math.abs(height - share) < 1e-9)).toBe(true);
    expect(five.heights[3]).toBeCloseTo(share, 9);
  });

  test("percentage tokens mean N per screen independent of extent and gap", () => {
    for (const token of ["50%", "33%", "25%", "20%"]) {
      const p = Number(token.slice(0, -1)) / 100;
      const k = Math.floor(1 / p + 1e-6);
      for (const viewportHeight of [600, 900, 1300]) {
        for (const gap of [0, 4, 12]) {
          const options = { ...VERTICAL_OPTIONS, viewportHeight, gap };
          const fit = paneHeights(verticalDoc(k, { fillMinLength: token }), options);
          expect(fit.root.overflowY).toBe(false);
          expect(fit.root.contentHeight).toBeCloseTo(viewportHeight, 5);
          const more = paneHeights(verticalDoc(k + 1, { fillMinLength: token }), options);
          expect(more.root.overflowY).toBe(true);
          for (let index = 0; index < k; index += 1) {
            expect(more.heights[index]!).toBeCloseTo(fit.heights[index]!, 9);
          }
        }
      }
    }
  });

  test("pixel soft floor adapts to screen size with no micro-scrollbar", () => {
    const four = paneHeights(verticalDoc(4, { fillMinLength: "180px" }));
    const expected = (900 - 3 * 8) / 4;
    expect(expected).toBe(219);
    expect(four.heights).toEqual([expected, expected, expected, expected]);
    expect(four.root.overflowY).toBe(false);
    expect(four.root.contentHeight).toBeCloseTo(900, 6);

    const five = paneHeights(verticalDoc(5, { fillMinLength: "180px" }));
    expect(five.heights.slice(0, 4)).toEqual([expected, expected, expected, expected]);
    expect(five.heights[4]).toBeCloseTo(expected, 9);
    expect(five.root.overflowY).toBe(true);
  });

  test("mixed fixed and fill children account for clamped fixed extents", () => {
    const twoFill = paneHeights(
      verticalDoc(3, {
        fillMinLength: "33%",
        sizes: [200, undefined, undefined],
      }),
    );
    // H 900, fixed 200, 2 fill: A = 900 - 200 - 1*8 = 692; share = (692 - 8)/2 = 342.
    expect(twoFill.heights).toEqual([200, 342, 342]);
    expect(twoFill.root.contentHeight).toBeCloseTo(900, 6);
    expect(twoFill.root.overflowY).toBe(false);

    // H 900, fixed 200, 3 fill: share 225.33 < 291.64 soft floor -> k=2 frozen share 342.
    const threeFill = paneHeights(
      verticalDoc(4, {
        fillMinLength: "33%",
        sizes: [200, undefined, undefined, undefined],
      }),
    );
    expect(threeFill.heights[0]).toBe(200);
    expect(threeFill.heights.slice(1)).toEqual([342, 342, 342]);
    expect(threeFill.root.overflowY).toBe(true);
  });

  test("A < L_eff falls back to the effective floor", () => {
    const doc = verticalDoc(3, {
      fillMinLength: "200px",
      sizes: [200, undefined, undefined],
    });
    const { heights, root } = paneHeights(doc);
    // A = 900 - 200 - 8 = 692? Use viewport 300 so A = 300 - 200 - 8 = 92 < 200.
    const small = paneHeights(doc, { ...VERTICAL_OPTIONS, viewportHeight: 300 });
    expect(small.heights).toEqual([200, 200, 200]);
    expect(small.root.overflowY).toBe(true);
    // Sanity: normal 900 viewport A >= 200 splits evenly.
    expect(heights[0]).toBe(200);
    expect(heights[1]).toBeCloseTo((900 - 200 - 8 - 8) / 2, 9);
    expect(root.overflowY).toBe(false);
  });

  test("fillMinLength null keeps unlimited equal splitting down to hard minimums", () => {
    const doc = verticalDoc(10, { fillMinLength: null });
    const { heights, root } = paneHeights(doc);
    const share = (900 - 9 * 8) / 10;
    expect(heights.every((height) => Math.abs(height - share) < 1e-9)).toBe(true);
    expect(root.overflowY).toBe(false);
    expect(root.contentHeight).toBeCloseTo(900, 6);
    expect(root.fillMinLength).toBeNull();
  });

  test("vertical pipes default to fill; hidden/tabs NodeBoxes carry fillMinLength", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            stripPosition: "left",
            fillMinLength: "25%",
            children: [
              { kind: "pane", id: "a" },
              { kind: "pane", id: "b" },
            ],
          },
        },
      ],
    });
    const { heights, root } = paneHeights(doc);
    expect(heights[0]).toBe(446);
    expect(heights[1]).toBe(446);
    expect(root.sizeMode).toBe("root");
    expect(root.fillMinLength).toBe("25%");

    const tabsDoc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            flow: "tabs",
            children: [
              { kind: "pipe", id: "shown", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
              { kind: "pipe", id: "hidden", flowAxis: "y", fillMinLength: null, children: [{ kind: "pane", id: "b" }] },
            ],
          },
        },
      ],
    });
    const geometry = computeGeometry(tabsDoc, VERTICAL_OPTIONS);
    expect(geometry.byId.get("shown")!.fillMinLength).toBe("33%");
    expect(geometry.byId.get("hidden")!.fillMinLength).toBeNull();
  });

  test("estimateFillVisibleCount reports N-per-screen and adaptive pixel counts", () => {
    expect(estimateFillVisibleCount("33%", 0, 0)).toBe(3);
    expect(estimateFillVisibleCount("25%", 123, 7)).toBe(4);
    expect(estimateFillVisibleCount("33%", 900, 8)).toBe(3);
    expect(estimateFillVisibleCount("50%", 700, 4)).toBe(2);
    expect(estimateFillVisibleCount("180px", 900, 8)).toBe(4);
    expect(estimateFillVisibleCount("180px", 500, 8)).toBe(2);
    expect(estimateFillVisibleCount(null, 900, 8)).toBeNull();
    expect(estimateFillVisibleCount(undefined, 900, 8)).toBe(3);
  });

  test("property: N <= k never overflows; k -> k+1 preserves the first k shares", () => {
    const percentCases = fc.constantFrom(
      { token: "50%", k: 2 },
      { token: "33%", k: 3 },
      { token: "25%", k: 4 },
      { token: "20%", k: 5 },
    );
    fc.assert(
      fc.property(
        percentCases,
        fc.integer({ min: 240, max: 1600 }),
        fc.integer({ min: 0, max: 24 }),
        fc.integer({ min: 1, max: 6 }),
        ({ token, k }, viewportHeight, gap, extra) => {
          const options = { ...VERTICAL_OPTIONS, viewportHeight, gap };
          const count = k + extra;
          const doc = verticalDoc(count, { fillMinLength: token });
          const { heights, root } = paneHeights(doc, options);
          const base = paneHeights(verticalDoc(k, { fillMinLength: token }), options);
          expect(base.root.overflowY).toBe(false);
          expect(base.root.contentHeight).toBeCloseTo(viewportHeight, 5);
          if (count === k) {
            expect(root.overflowY).toBe(false);
            expect(root.contentHeight).toBeCloseTo(viewportHeight, 5);
            expect(heights.every((h) => Math.abs(h - base.heights[0]!) < 1e-6)).toBe(true);
          } else {
            expect(root.overflowY).toBe(true);
            for (let index = 0; index < k; index += 1) {
              expect(heights[index]!).toBeCloseTo(base.heights[index]!, 9);
            }
          }
        },
      ),
      { numRuns: 80 },
    );
  });

  test("property: adaptive pixel floor fits exactly k complete shares", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 400, max: 1600 }),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 1, max: 8 }),
        (viewportHeight, gap, extra) => {
          const options = { ...VERTICAL_OPTIONS, viewportHeight, gap };
          const floor = 180;
          const k = Math.floor((viewportHeight + gap) / (floor + gap) + 1e-6);
          const count = k + extra;
          const doc = verticalDoc(count, { fillMinLength: `${floor}px` });
          const { heights, root } = paneHeights(doc, options);
          const base = paneHeights(
            verticalDoc(k, { fillMinLength: `${floor}px` }),
            options,
          );
          expect(base.root.overflowY).toBe(false);
          expect(base.root.contentHeight).toBeCloseTo(viewportHeight, 5);
          const share = (viewportHeight - (count - 1) * gap) / count;
          if (count === k) {
            expect(root.overflowY).toBe(false);
          } else if (share >= floor - 0.5) {
            // Geometry keeps an even split inside its 0.5px floor tolerance.
            expect(root.overflowY).toBe(false);
            for (const height of heights) {
              expect(height).toBeCloseTo(share, 6);
            }
          } else {
            expect(root.overflowY).toBe(true);
            for (let index = 0; index < k; index += 1) {
              expect(heights[index]!).toBeCloseTo(base.heights[index]!, 9);
            }
          }
        },
      ),
      { numRuns: 80 },
    );
  });
});

describe("cross-axis wrap/group sizing for vertical fill columns", () => {
  test("horizontal pane sizes/paneSizes are not materialized as vertical heights", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "a", size: 300 },
              { kind: "pane", id: "b", size: 500 },
            ],
          },
        },
      ],
    });
    const grouped = applyCommand(doc, {
      type: "groupPanes",
      paneIds: ["a", "b"],
      pipe: { kind: "pipe", id: "colY", flowAxis: "y", children: [] },
      parentId: "root",
      index: 0,
      anchorPaneId: "a",
      paneSizes: { a: 300, b: 500 },
    });
    expect((grouped.nodes.a as { size?: unknown }).size).toBeUndefined();
    expect((grouped.nodes.b as { size?: unknown }).size).toBeUndefined();
    // The two panes split the vertical column equally (fill default), not 300/500.
    const colGeo = computeGeometry(grouped, {
      ...VERTICAL_OPTIONS,
      viewportWidth: 600,
      viewportHeight: 900,
    });
    const col = colGeo.byId.get("colY")!;
    expect(col.flowAxis).toBe("y");
    expect(colGeo.byId.get("a")!.height).toBeCloseTo(colGeo.byId.get("b")!.height, 6);
    expect(colGeo.byId.get("a")!.sizeMode).toBe("fill");

    const wrapped = applyCommand(doc, {
      type: "wrapPane",
      paneId: "a",
      pipe: { kind: "pipe", id: "wrapY", flowAxis: "y", children: [] },
      parentId: "root",
      index: 0,
      paneSize: 300,
    });
    expect((wrapped.nodes.a as { size?: unknown }).size).toBeUndefined();
    expect((wrapped.nodes.wrapY as Pipe).children).toEqual(["a"]);
  });
});

describe("equalizePipe command", () => {
  function docWithSizes(): LayoutDoc {
    return createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [
              { kind: "pane", id: "a", size: 120 },
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                size: "fill",
                children: [
                  { kind: "pane", id: "inner", size: 222 },
                  { kind: "pane", id: "inner2" },
                ],
              },
              { kind: "pane", id: "b" },
              { kind: "pane", id: "c", size: "fit" },
            ],
          },
        },
      ],
    });
  }

  test("clears direct child sizes only, is undoable and no-op returns the same doc reference", () => {
    const doc = docWithSizes();
    const equalized = applyCommand(doc, { type: "equalizePipe", pipeId: "root" });
    expect(equalized).not.toBe(doc);
    for (const childId of ["a", "group", "b", "c"]) {
      expect((equalized.nodes[childId] as { size?: unknown }).size).toBeUndefined();
    }
    // Nested child inside `group` is not a direct child: keep its size.
    expect((equalized.nodes.inner as { size?: unknown }).size).toBe(222);

    // Second equalize on root is a no-op with the exact same reference.
    expect(applyCommand(equalized, { type: "equalizePipe", pipeId: "root" })).toBe(equalized);
    // Pipe whose direct children have no sizes is also a no-op.
    const grouped = applyCommand(equalized, { type: "equalizePipe", pipeId: "group" });
    expect((grouped.nodes.inner as { size?: unknown }).size).toBeUndefined();
    expect(applyCommand(grouped, { type: "equalizePipe", pipeId: "group" })).toBe(grouped);

    // Unknown / non-pipe ids are rejected and leave the doc reference intact.
    expect(validateCommand(doc, { type: "equalizePipe", pipeId: "missing" })).toContain(
      "equalizePipe",
    );
    expect(validateCommand(doc, { type: "equalizePipe", pipeId: "a" })).toContain(
      "equalizePipe",
    );
    expect(applyCommand(doc, { type: "equalizePipe", pipeId: "missing" })).toBe(doc);
    expect(applyCommand(doc, { type: "equalizePipe", pipeId: "a" })).toBe(doc);

    // History restores the exact previous sizes and redo re-applies.
    const history = createHistory(doc);
    history.apply({ type: "equalizePipe", pipeId: "root" });
    expect((history.doc.nodes.a as { size?: unknown }).size).toBeUndefined();
    history.undo();
    expect(history.doc).toBe(doc);
    expect((history.doc.nodes.a as { size?: unknown }).size).toBe(120);
    expect((history.doc.nodes.group as { size?: unknown }).size).toBe("fill");
    expect((history.doc.nodes.c as { size?: unknown }).size).toBe("fit");
    history.redo();
    expect((history.doc.nodes.a as { size?: unknown }).size).toBeUndefined();
  });

  test("hidden-scope classification follows the target pipe", () => {
    const hiddenDoc = createLayout({
      layers: [
        {
          id: "_hidden",
          root: {
            kind: "pipe",
            id: "_root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "_a", size: 100 }],
          },
        },
      ],
    });
    expect(isHiddenCommand(hiddenDoc, { type: "equalizePipe", pipeId: "_root" })).toBe(true);
    expect(isHiddenCommand(docWithSizes(), { type: "equalizePipe", pipeId: "root" })).toBe(false);
  });
});
