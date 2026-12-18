import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  computeGeometry,
  createHistory,
  createLayout,
  dropIndexInPipe,
  planPipeExpandOverrides,
  resolvePipeTraits,
  scrollPlanForNode,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type Pane,
  type Pipe,
} from "../src/index.ts";

function planExpandSizes(
  doc: Parameters<typeof planPipeExpandOverrides>[0],
  targetId: Parameters<typeof planPipeExpandOverrides>[1],
  options?: Parameters<typeof planPipeExpandOverrides>[2],
): Record<string, number> {
  return planPipeExpandOverrides(doc, targetId, options).sizes ?? {};
}

const opts = {
  gap: 8,
  padding: 10,
  viewportWidth: 800,
  viewportHeight: 600,
  headerSize: 20,
  minPaneWidth: 50,
  minPaneHeight: 50,
  minPipeSize: 50,
  maxPipeSize: 2400,
  defaultPaneExtent: 100,
  defaultPipeSize: 400,
};

function stripDoc(position: "bottom" | "top" | "left" | "right"): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          stripPosition: position,
          children: [
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              size: 320,
              stripPosition: position,
              children: [
                { kind: "pane", id: "a", size: 100 },
                { kind: "pane", id: "b", size: 120 },
              ],
            },
          ],
        },
      },
    ],
  });
}

describe("stripPosition geometry", () => {
  test("bottom keeps legacy stripHeight fields and inner box", () => {
    const geo = computeGeometry(stripDoc("bottom"), opts);
    const root = geo.byId.get("root")!;
    expect(root.stripPosition).toBe("bottom");
    expect(root.stripHeight).toBe(20);
    expect(root.stripWidth).toBe(0);
    expect(root.stripRect).toEqual({ x: 10, y: 570, width: 780, height: 20 });
    expect(root.inner).toEqual({ x: 10, y: 10, width: 780, height: 560 });
    expect(geo.byId.get(root.childIds[0]!)!.x).toBe(10);
    expect(geo.byId.get(root.childIds[0]!)!.y).toBe(10);
    const col = geo.byId.get("col")!;
    expect(col.stripHeight).toBe(20);
    expect(col.inner).toEqual({ x: 10, y: 10, width: 320, height: 540 });
    expect(col.stripRect).toEqual({ x: 10, y: 550, width: 320, height: 20 });
  });

  test("top strip shifts inner and child origin down", () => {
    const geo = computeGeometry(stripDoc("top"), opts);
    const root = geo.byId.get("root")!;
    expect(root.stripPosition).toBe("top");
    expect(root.stripRect).toEqual({ x: 10, y: 10, width: 780, height: 20 });
    expect(root.inner).toEqual({ x: 10, y: 30, width: 780, height: 560 });
    expect(geo.byId.get(root.childIds[0]!)!.y).toBe(30);
    const col = geo.byId.get("col")!;
    expect(col.stripRect).toEqual({ x: 10, y: 30, width: 320, height: 20 });
    expect(col.inner).toEqual({ x: 10, y: 50, width: 320, height: 540 });
    expect(geo.byId.get(col.childIds[0]!)!.y).toBe(50);
  });

  test("left/right strips consume width and shift inner origin", () => {
    const left = computeGeometry(stripDoc("left"), opts);
    const leftRoot = left.byId.get("root")!;
    expect(leftRoot.stripPosition).toBe("left");
    expect(leftRoot.stripWidth).toBe(20);
    expect(leftRoot.stripHeight).toBe(0);
    expect(leftRoot.stripRect).toEqual({ x: 10, y: 10, width: 20, height: 580 });
    expect(leftRoot.inner).toEqual({ x: 30, y: 10, width: 760, height: 580 });
    expect(left.byId.get(leftRoot.childIds[0]!)!.x).toBe(30);
    const leftCol = left.byId.get("col")!;
    expect(leftCol.stripRect).toEqual({ x: 30, y: 10, width: 20, height: 580 });
    expect(leftCol.inner).toEqual({ x: 50, y: 10, width: 300, height: 580 });
    expect(left.byId.get(leftCol.childIds[0]!)!.x).toBe(50);

    const right = computeGeometry(stripDoc("right"), opts);
    const rightRoot = right.byId.get("root")!;
    expect(rightRoot.stripRect).toEqual({ x: 770, y: 10, width: 20, height: 580 });
    expect(rightRoot.inner).toEqual({ x: 10, y: 10, width: 760, height: 580 });
    expect(right.byId.get(rightRoot.childIds[0]!)!.x).toBe(10);
    const rightCol = right.byId.get("col")!;
    expect(rightCol.stripRect).toEqual({ x: 310, y: 10, width: 20, height: 580 });
    expect(rightCol.inner).toEqual({ x: 10, y: 10, width: 300, height: 580 });
  });

  test("stripPosition is inherited with null reset and command updates/no-ops", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            stripPosition: "top",
            children: [
              { kind: "pipe", id: "inherit", flowAxis: "y", children: [{ kind: "pane", id: "a" }] },
              { kind: "pipe", id: "reset", flowAxis: "y", stripPosition: null, children: [{ kind: "pane", id: "b" }] },
            ],
          },
        },
      ],
    });
    expect(resolvePipeTraits(doc, "inherit").stripPosition).toBe("top");
    expect(resolvePipeTraits(doc, "reset").stripPosition).toBe("bottom");
    expect(
      validateCommand(doc, { type: "set-pipe-traits", pipeId: "inherit", patches: [{ trait: "stripPosition", value: "nope" as "left" }] }),
    ).toContain("stripPosition");
    expect(
      applyCommand(doc, { type: "set-pipe-traits", pipeId: "inherit", patches: [{ trait: "stripPosition", value: "top" }] }),
    ).toBe(doc);
    const updated = applyCommand(doc, { type: "set-pipe-traits", pipeId: "inherit", patches: [{ trait: "stripPosition", value: "right" }] });
    expect(resolvePipeTraits(updated, "inherit").stripPosition).toBe("right");
    const reset = applyCommand(updated, { type: "set-pipe-traits", pipeId: "inherit", patches: [{ trait: "stripPosition", value: null }] });
    expect(resolvePipeTraits(reset, "inherit").stripPosition).toBe("bottom");
    const history = createHistory(doc);
    expect(history.apply({ type: "set-pipe-traits", pipeId: "inherit", patches: [{ trait: "stripPosition", value: "left" }] })).toBe(true);
    expect(resolvePipeTraits(history.doc, "inherit").stripPosition).toBe("left");
    expect(history.undo()).toBe(true);
    expect(resolvePipeTraits(history.doc, "inherit").stripPosition).toBe("top");
  });

  test("scroll plan, drop offset and expand use the inner rect for side strips", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            stripPosition: "left",
            children: [
              { kind: "pipe", id: "c1", flowAxis: "y", size: 300, children: [{ kind: "pane", id: "a" }] },
              { kind: "pipe", id: "c2", flowAxis: "y", size: 300, children: [{ kind: "pane", id: "b" }] },
              { kind: "pipe", id: "c3", flowAxis: "y", size: 300, children: [{ kind: "pane", id: "c" }] },
            ],
          },
        },
      ],
    });
    const geo = computeGeometry(doc, opts);
    const root = geo.byId.get("root")!;
    expect(root.contentWidth).toBeGreaterThan(root.inner.width);
    const plan = scrollPlanForNode(geo, "c", "start");
    const step = plan.find((item) => item.pipeId === "root")!;
    // offset relative to inner origin (root.inner.x=30), minus padding 10.
    expect(step.left).toBeGreaterThan(0);

    const planExpand = planExpandSizes(doc, "c1", opts);
    expect(planExpand.c1).toBe(root.inner.width);

    // dropIndex uses the inner-origin-relative offset; at 0 it inserts first.
    expect(dropIndexInPipe(geo, "root", 0, "b")).toBe(0);
    const first = geo.byId.get(root.childIds[0]!)!;
    expect(dropIndexInPipe(geo, "root", first.width + 1, "b")).toBe(1);
  });
});

describe("size preservation across axis changes", () => {
  test("group-panes inherits the anchor target pane's slot width and clears cross-axis child sizes", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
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
    const next = applyCommand(doc, {
      type: "group-panes",
      paneIds: ["b", "a"],
      pipe: { kind: "pipe", id: "stack", flowAxis: "y", children: [] },
      parentId: "root",
      index: 0,
      anchorPaneId: "a",
    });
    const stack = next.nodes.stack as Pipe;
    expect(stack.size).toBe(300);
    expect((next.nodes.a as Pane).size).toBeUndefined();
    expect((next.nodes.b as Pane).size).toBeUndefined();
    const geo = computeGeometry(next, opts);
    expect(geo.byId.get("stack")!.width).toBe(300);
    // Same-axis grouping preserves child size tokens.
    const docY = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [
              { kind: "pane", id: "a", size: 100 },
              { kind: "pane", id: "b", size: 120 },
            ],
          },
        },
      ],
    });
    const nextY = applyCommand(docY, {
      type: "group-panes",
      paneIds: ["a", "b"],
      pipe: { kind: "pipe", id: "stack", flowAxis: "y", children: [] },
      parentId: "root",
      index: 0,
    });
    expect((nextY.nodes.stack as Pipe).size).toBe(100);
    expect((nextY.nodes.a as Pane).size).toBe(100);
    expect((nextY.nodes.b as Pane).size).toBe(120);
  });

  test("group-panes collapsing a parent inherits the replaced pipe's slot size", () => {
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
                id: "col",
                flowAxis: "y",
                size: 320,
                children: [{ kind: "pane", id: "a" }],
              },
              { kind: "pane", id: "b", size: 200 },
            ],
          },
        },
      ],
    });
    const next = applyCommand(doc, {
      type: "group-panes",
      paneIds: ["a", "b"],
      pipe: { kind: "pipe", id: "new", flowAxis: "x", children: [] },
      parentId: "col",
      index: 0,
      anchorPaneId: "a",
    });
    expect((next.nodes.root as Pipe).children).toEqual(["new"]);
    expect((next.nodes.new as Pipe).size).toBe(320);
  });

  test("wrap-pane keeps the source column slot width and pane cross-axis metadata", () => {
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
                id: "col",
                flowAxis: "y",
                size: 430,
                children: [
                  { kind: "pane", id: "a", size: 120 },
                  { kind: "pane", id: "b", size: 80 },
                ],
              },
              { kind: "pane", id: "c" },
            ],
          },
        },
      ],
    });
    const next = applyCommand(doc, {
      type: "wrap-pane",
      paneId: "a",
      pipe: { kind: "pipe", id: "wrapped", flowAxis: "y", children: [] },
      parentId: "root",
      index: 1,
    });
    expect(next.nodes.col).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "wrapped", "c"]);
    expect((next.nodes.b as Pane).size).toBe(430);
    expect((next.nodes.wrapped as Pipe).size).toBe(430);
    // Same-axis wrapper -> pane size token stays along y.
    expect(next.nodes.wrapped && (next.nodes.wrapped as Pipe).children).toEqual(["a"]);
    expect((next.nodes.a as Pane).size).toBe(120);
  });

  test("dissolve-pipe propagates width across axes, same-axis keeps child sizes", () => {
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
                id: "col",
                flowAxis: "y",
                size: 460,
                children: [
                  { kind: "pane", id: "a", size: 90 },
                  { kind: "pane", id: "b" },
                ],
              },
            ],
          },
        },
      ],
    });
    const next = applyCommand(doc, { type: "dissolve-pipe", pipeId: "col" });
    expect((next.nodes.a as Pane).size).toBe(460);
    expect((next.nodes.b as Pane).size).toBe(460);
    const geo = computeGeometry(next, opts);
    expect(geo.byId.get("a")!.width).toBe(460);
    expect(geo.byId.get("b")!.width).toBe(460);

    const sameAxisDoc = createLayout({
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
                id: "row",
                flowAxis: "x",
                size: 500,
                children: [
                  { kind: "pane", id: "a", size: 180 },
                  { kind: "pane", id: "b", size: 220 },
                ],
              },
            ],
          },
        },
      ],
    });
    const same = applyCommand(sameAxisDoc, { type: "dissolve-pipe", pipeId: "row" });
    expect((same.nodes.a as Pane).size).toBe(180);
    expect((same.nodes.b as Pane).size).toBe(220);
  });

  test("leaving a two-pane group ungroups the remaining sibling into the parent", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "grp", flowAxis: "y", size: 460, children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] },
            ],
          },
        },
      ],
    });
    const next = applyCommand(doc, { type: "move-pane", paneId: "a", parentId: "root", index: 1 });
    expect(next.nodes.grp).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["b", "a"]);
    expect((next.nodes.b as Pane).size).toBe(460);
    expect((next.nodes.root as Pipe).children.map((id) => next.nodes[id]?.kind)).toEqual(["pane", "pane"]);
    const history = createHistory(doc);
    expect(history.apply({ type: "move-pane", paneId: "a", parentId: "root", index: 1 })).toBe(true);
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.grp as Pipe).children).toEqual(["a", "b"]);
  });

  test("cross-axis move clears stale axis-relative size tokens", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "a", size: 260 },
              {
                kind: "pipe",
                id: "col",
                flowAxis: "y",
                size: 300,
                children: [{ kind: "pane", id: "b", size: 120 }],
              },
              {
                kind: "pipe",
                id: "col2",
                flowAxis: "y",
                size: 350,
                children: [{ kind: "pane", id: "c", size: 80 }],
              },
            ],
          },
        },
      ],
    });
    const moved = applyCommand(doc, {
      type: "move-pane",
      paneId: "a",
      parentId: "col",
      index: 1,
    });
    expect((moved.nodes.a as Pane).size).toBeUndefined();
    // Moving a pipe across axes clears the pipe's parent-axis size token.
    const movedPipe = applyCommand(doc, {
      type: "move-pipe",
      pipeId: "col",
      parentId: "col2",
      index: 1,
    });
    expect((movedPipe.nodes.col as Pipe).size).toBeUndefined();
  });
});


test("scrollPadding reserves inner inset on every pipe while preserving fit and scroll math", () => {
  const doc = createLayout({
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
              id: "col",
              flowAxis: "y",
              children: [
                { kind: "pane", id: "p1", title: "one" },
                { kind: "pane", id: "p2", title: "two" },
              ],
            },
          ],
        },
      },
    ],
  });
  const pad = 4;
  const geo = computeGeometry(doc, {
    viewportWidth: 1000,
    viewportHeight: 600,
    padding: 10,
    gap: 8,
    scrollPadding: pad,
    headerSize: 30,
  });
  const root = geo.layerById.get("main")!.root;
  // Outer box is unchanged by scrollPadding; inner shrinks on both axes.
  expect(root.x).toBe(10);
  expect(root.width).toBe(980);
  expect(root.inner.x).toBe(10 + pad);
  expect(root.inner.y).toBe(10 + pad);
  expect(root.inner.width).toBe(980 - pad * 2);
  expect(root.inner.height).toBe(600 - 20 - 30 - pad * 2);
  const col = geo.byId.get(root.childIds[0]!)!;
  expect(col.x).toBe(root.inner.x);
  expect(col.y).toBe(root.inner.y);
  expect(col.height).toBe(root.inner.height);
  expect(col.inner.x).toBe(col.x + pad);
  expect(col.inner.width).toBe(col.width - pad * 2);
  expect(col.inner.height).toBe(col.height - 30 - pad * 2);
  // Children fit inside the inset inner rect and scroll extents include margins.
  expect(geo.byId.get(col.childIds[0]!)!.x).toBe(col.inner.x);
  expect(geo.byId.get(col.childIds[0]!)!.width).toBe(col.inner.width);
  expect(col.contentHeight).toBeGreaterThanOrEqual(col.inner.height);
  // Expand plan forces the target to the parent's inset inner extent.
  const plan = planExpandSizes(doc, col.id, {
    viewportWidth: 1000,
    viewportHeight: 600,
    padding: 10,
    scrollPadding: pad,
    headerSize: 30,
  });
  expect(plan[col.id]).toBe(root.inner.width);
});


test("group-panes paneSizes and wrap-pane paneSize materialize implicit flow-axis lengths", () => {
  const doc = createLayout({
    layers: [
      {
        id: "main",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          maxLength: null,
          children: [
            { kind: "pane", id: "a" },
            { kind: "pane", id: "b" },
          ],
        },
      },
    ],
  });
  const grouped = applyCommand(doc, {
    type: "group-panes",
    paneIds: ["a", "b"],
    pipe: { kind: "pipe", id: "row", flowAxis: "x", children: [] },
    parentId: "root",
    index: 0,
    anchorPaneId: "a",
    paneSizes: { a: 320, b: 480 },
  });
  expect((grouped.nodes.a as Pane).size).toBe(320);
  expect((grouped.nodes.b as Pane).size).toBe(480);
  expect((grouped.nodes.root as Pipe).children).toEqual(["row"]);
  const geo = computeGeometry(grouped, opts);
  expect(geo.byId.get("a")!.width).toBe(320);
  expect(geo.byId.get("b")!.width).toBe(480);

  const wrapped = applyCommand(doc, {
    type: "wrap-pane",
    paneId: "a",
    pipe: { kind: "pipe", id: "solo", flowAxis: "x", children: [] },
    parentId: "root",
    index: 0,
    paneSize: 360,
  });
  expect((wrapped.nodes.a as Pane).size).toBe(360);
  expect(
    computeGeometry(wrapped, opts).byId.get("a")!.width,
  ).toBe(360);

  const badGroup: LayoutCommand = {
    type: "group-panes",
    paneIds: ["a", "b"],
    pipe: { kind: "pipe", id: "row2", flowAxis: "x", children: [] },
    parentId: "root",
    paneSizes: { z: 100 },
  };
  expect(validateCommand(doc, badGroup)).toBe("group-panes: paneSizes key z is not in paneIds");
  const badGroupValue: LayoutCommand = {
    type: "group-panes",
    paneIds: ["a", "b"],
    pipe: { kind: "pipe", id: "row3", flowAxis: "x", children: [] },
    parentId: "root",
    paneSizes: { a: -5 },
  };
  expect(validateCommand(doc, badGroupValue)).toBe(
    'group-panes: paneSizes.a must be a number | "fit" | "fill"',
  );
  const badWrap: LayoutCommand = {
    type: "wrap-pane",
    paneId: "a",
    pipe: { kind: "pipe", id: "solo2", flowAxis: "x", children: [] },
    parentId: "root",
    paneSize: Number.NaN,
  };
  expect(validateCommand(doc, badWrap)).toBe(
    'wrap-pane: paneSize must be a number | "fit" | "fill"',
  );
});
