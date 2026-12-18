import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  applyCommand,
  createHistory,
  createLayout,
  emptyLayout,
  pathOf,
  planPipeExpandOverrides,
  validateCommand,
  type LayoutDoc,
  type LayoutOptions,
  type NodeBox,
  type Pipe,
} from "../src/index.ts";

function planExpandSizes(
  doc: Parameters<typeof planPipeExpandOverrides>[0],
  targetId: Parameters<typeof planPipeExpandOverrides>[1],
  options?: Parameters<typeof planPipeExpandOverrides>[2],
): Record<string, number> {
  return planPipeExpandOverrides(doc, targetId, options).sizes ?? {};
}
import { computeGeometry } from "../src/geometry.ts";
import { nextRootPipeLabel } from "../src/doc.ts";

const OPTIONS: Partial<LayoutOptions> = {
  viewportWidth: 1000,
  viewportHeight: 700,
  gap: 10,
  padding: 10,
  headerSize: 20,
  minPaneHeight: 40,
  minPaneWidth: 40,
  minPipeSize: 0,
  maxPipeSize: 9999,
};

function innerFlow(box: NodeBox): number {
  if (box.kind !== "pipe" || box.flowAxis === null) throw new Error("not a pipe");
  return box.flowAxis === "x" ? box.width : box.height - box.stripHeight;
}

function flowExtent(box: NodeBox, parent: NodeBox): number {
  return parent.flowAxis === "x" ? box.width : box.height;
}

function crossExtent(box: NodeBox, parent: NodeBox): number {
  return parent.flowAxis === "x" ? box.height : box.width;
}

function parentInnerCross(box: NodeBox): number {
  return box.flowAxis === "x" ? box.height - box.stripHeight : box.width;
}

describe("default root pipeName", () => {
  test("layer roots default to niri; nested pipes default to Group N", () => {
    const empty = emptyLayout();
    const root = empty.nodes[empty.layers[0]!.rootId];
    expect(root?.kind === "pipe" ? root.label : null).toBe("niri");

    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "a", flowAxis: "y", children: [{ kind: "pane", id: "p" }] },
              { kind: "pipe", id: "b", flowAxis: "y", children: [{ kind: "pane", id: "q" }] },
            ],
          },
        },
      ],
    });
    expect((doc.nodes.root as Pipe).label).toBe("niri");
    expect((doc.nodes.a as Pipe).label).toBe("Group 1");
    expect((doc.nodes.b as Pipe).label).toBe("Group 2");
  });

  test("explicit root labels win; extra unlabelled layer roots get niri N", () => {
    const explicit = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", label: "custom", children: [] } }],
    });
    expect((explicit.nodes.root as Pipe).label).toBe("custom");

    const multi = createLayout({
      layers: [
        { id: "L1", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] } },
        { id: "L2", root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] } },
      ],
    });
    expect((multi.nodes.r1 as Pipe).label).toBe("niri");
    expect((multi.nodes.r2 as Pipe).label).toBe("niri 2");
    expect(nextRootPipeLabel(multi.nodes, "r2")).toBe("niri 2");
  });

  test("resetting a root label with set-pipe-meta(label: null) returns niri", () => {
    const doc = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }],
    });
    const renamed = applyCommand(doc, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "label", value: "Work" }] });
    expect((renamed.nodes.root as Pipe).label).toBe("Work");
    const reset = applyCommand(renamed, { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "label", value: null }] });
    expect((reset.nodes.root as Pipe).label).toBe("niri");
  });
});

describe("dissolve-pipe command", () => {
  function doc(): LayoutDoc {
    return createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "before" },
              {
                kind: "pipe",
                id: "col",
                flowAxis: "y",
                label: "Column",
                size: 300,
                children: [
                  { kind: "pane", id: "a", title: "A", size: 120 },
                  { kind: "pane", id: "b", title: "B" },
                ],
              },
              { kind: "pane", id: "after" },
            ],
          },
          activePaneId: "b",
        },
      ],
    });
  }

  test("rejects unknown and root pipes without mutating the document", () => {
    const initial = doc();
    expect(validateCommand(initial, { type: "dissolve-pipe", pipeId: "missing" })).toContain("unknown");
    expect(validateCommand(initial, { type: "dissolve-pipe", pipeId: "root" })).toContain("root");
    expect(applyCommand(initial, { type: "dissolve-pipe", pipeId: "root" })).toBe(initial);
    expect(applyCommand(initial, { type: "dissolve-pipe", pipeId: "missing" })).toBe(initial);
  });

  test("promotes children into the parent slot in order and keeps metadata/focus", () => {
    const initial = doc();
    const next = applyCommand(initial, { type: "dissolve-pipe", pipeId: "col" });
    expect(next).not.toBe(initial);
    expect(next.nodes.col).toBeUndefined();
    expect((next.nodes.root as Pipe).children).toEqual(["before", "a", "b", "after"]);
    // Cross-axis ungroup propagates the dissolved column width to promoted children.
    expect(next.nodes.a).toEqual({ kind: "pane", id: "a", title: "A", size: 300 });
    expect(next.nodes.b).toEqual({ kind: "pane", id: "b", title: "B", size: 300 });
    expect(next.layers[0]!.activePaneId).toBe("b");
    // Original document is untouched.
    expect((initial.nodes.col as Pipe).children).toEqual(["a", "b"]);
    expect((initial.nodes.root as Pipe).children).toEqual(["before", "col", "after"]);
    // Undo / redo restores the exact group.
    const history = createHistory(initial);
    expect(history.apply({ type: "dissolve-pipe", pipeId: "col" })).toBe(true);
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.col as Pipe).children).toEqual(["a", "b"]);
    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.col).toBeUndefined();
  });

  test("dissolving an empty pipe removes it and prunes empty parents unless keepEmptyPipes", () => {
    const initial = createLayout({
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
                id: "outer",
                flowAxis: "y",
                children: [{ kind: "pipe", id: "empty", flowAxis: "x", children: [] }],
              },
            ],
          },
        },
      ],
    });
    const pruned = applyCommand(initial, { type: "dissolve-pipe", pipeId: "empty" });
    expect(pruned.nodes.empty).toBeUndefined();
    expect(pruned.nodes.outer).toBeUndefined();
    expect((pruned.nodes.root as Pipe).children).toEqual([]);

    const kept = applyCommand(initial, { type: "dissolve-pipe", pipeId: "empty" }, { keepEmptyPipes: true });
    expect(kept.nodes.empty).toBeUndefined();
    expect((kept.nodes.outer as Pipe).children).toEqual([]);
  });
});

describe("planPipeExpand (in-layout expand, keeps scroll)", () => {
  test("root x → column y: column gets full root width, panes get height after both strips", () => {
    const initial = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "left", size: 200 },
              {
                kind: "pipe",
                id: "col",
                flowAxis: "y",
                size: 300,
                children: [
                  { kind: "pane", id: "p1", size: "fit" },
                  { kind: "pane", id: "p2", size: "fit" },
                ],
              },
              { kind: "pane", id: "right", size: 100 },
            ],
          },
        },
      ],
    });
    const snapshot = JSON.stringify(initial);
    const sizes = planExpandSizes(initial, "col", OPTIONS);
    // Root box: 1000-20 = 980 wide, 700-20 = 680 tall. Root strip = 20 -> inner 660.
    // col is a path child of root x -> width 980, height 660.
    // col has 2 children -> strip 20 -> panes height = 640 each.
    expect(sizes.col).toBeCloseTo(980, 6);
    expect(sizes.p1).toBeCloseTo(640, 6);
    expect(sizes.p2).toBeCloseTo(640, 6);
    expect(sizes.left).toBeUndefined();
    expect(sizes.right).toBeUndefined();
    expect(JSON.stringify(initial)).toBe(snapshot);
    expect(planExpandSizes(initial, "col", OPTIONS)).toEqual(sizes);

    const geometry = computeGeometry(initial, OPTIONS, {}, { sizes });
    expect(geometry.byId.get("root")!.width).toBeCloseTo(980, 6);
    expect(geometry.byId.get("root")!.stripHeight).toBe(20);
    const col = geometry.byId.get("col")!;
    expect(col.width).toBeCloseTo(980, 6);
    expect(col.height).toBeCloseTo(660, 6);
    expect(col.stripHeight).toBe(20);
    expect(col.contentHeight).toBeCloseTo(640 * 2 + 10, 6);
    expect(col.overflowY).toBe(true);
    expect(geometry.byId.get("left")!.width).toBeCloseTo(200, 6);
    expect(geometry.byId.get("right")!.width).toBeCloseTo(100, 6);
    for (const id of ["p1", "p2"]) {
      const pane = geometry.byId.get(id)!;
      expect(pane.width).toBeCloseTo(980, 6);
      expect(pane.height).toBeCloseTo(640, 6);
    }
    // Document is still untouched and normal geometry ignores the plan.
    expect(JSON.stringify(initial)).toBe(snapshot);
    const normal = computeGeometry(initial, OPTIONS);
    expect(normal.byId.get("col")!.width).toBeCloseTo(300, 6);
  });

  test("deep mixed axes root x → outer y → row x: every edge fills its own parent inner flow", () => {
    const initial = createLayout({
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
                id: "outer",
                flowAxis: "y",
                children: [
                  {
                    kind: "pipe",
                    id: "row",
                    flowAxis: "x",
                    children: [{ kind: "pane", id: "p1" }, { kind: "pane", id: "p2" }],
                  },
                  { kind: "pane", id: "sibling" },
                ],
              },
              { kind: "pane", id: "other" },
            ],
          },
        },
      ],
    });
    const sizes = planExpandSizes(initial, "row", OPTIONS);
    // root 980×680, strip 20 => inner 980×660.
    // outer (path child of root x): 980×660, strip 20 => innerFlow y 640.
    // row (path child of outer y): 980×640, strip 20 => inner 980×620.
    // row children (x): width 980, height 620.
    expect(sizes.outer).toBeCloseTo(980, 6);
    expect(sizes.row).toBeCloseTo(640, 6);
    expect(sizes.p1).toBeCloseTo(980, 6);
    expect(sizes.p2).toBeCloseTo(980, 6);
    // Sibling branches outside the target path/subtree keep their normal sizes.
    expect(sizes.sibling).toBeUndefined();

    const geometry = computeGeometry(initial, OPTIONS, {}, { sizes });
    expect(geometry.byId.get("outer")!.width).toBeCloseTo(980, 6);
    expect(geometry.byId.get("outer")!.height).toBeCloseTo(660, 6);
    expect(geometry.byId.get("outer")!.stripHeight).toBe(20);
    expect(geometry.byId.get("row")!.width).toBeCloseTo(980, 6);
    expect(geometry.byId.get("row")!.height).toBeCloseTo(640, 6);
    expect(geometry.byId.get("row")!.stripHeight).toBe(20);
    for (const id of ["p1", "p2"]) {
      const pane = geometry.byId.get(id)!;
      expect(pane.width).toBeCloseTo(980, 6);
      expect(pane.height).toBeCloseTo(620, 6);
      expect(pane.height).toBeCloseTo(
        geometry.byId.get("row")!.height - geometry.byId.get("row")!.stripHeight,
        6,
      );
    }
    const row = geometry.byId.get("row")!;
    expect(row.contentWidth).toBeCloseTo(980 * 2 + 10, 6);
    expect(row.overflowX).toBe(true);
    // Other branches keep their normal sizes.
    expect(geometry.byId.get("sibling")!.width).toBeCloseTo(980, 6);
    expect(geometry.byId.get("other")!.width).toBeGreaterThan(0);
  });

  test("root and unknown targets are no-ops; plan works for pane-free pipe too", () => {
    const initial = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pipe", id: "col", flowAxis: "y", children: [] }],
          },
        },
      ],
    });
    expect(planExpandSizes(initial, "root", OPTIONS)).toEqual({});
    expect(planExpandSizes(initial, "missing", OPTIONS)).toEqual({});
    expect(planExpandSizes(initial, "col", OPTIONS)).toEqual({ col: 980 });
  });

  test("property: plan sizes equal parent inner flow for every path/subtree edge and keep geometry valid", () => {
    const opArb = fc.record({
      parent: fc.nat(7),
      kind: fc.constantFrom<"pipe" | "pane">("pipe", "pane"),
      axis: fc.constantFrom<"x" | "y">("x", "y"),
      size: fc.constantFrom<"none" | "fit" | "fill" | "fixed">("none", "fit", "fill", "fixed"),
    });
    const specArb = fc.record({
      ops: fc.array(opArb, { minLength: 2, maxLength: 12 }),
      targetPick: fc.nat(20),
    });
    fc.assert(
      fc.property(specArb, ({ ops, targetPick }) => {
        const nodes: LayoutDoc["nodes"] = {
          root: { kind: "pipe", id: "root", flowAxis: "x", label: "niri", children: [] },
        };
        const pipes: Pipe[] = [nodes.root as Pipe];
        let paneSeq = 0;
        for (const [index, op] of ops.entries()) {
          const parent = pipes[op.parent % pipes.length]!;
          if (op.kind === "pane") {
            const id = `p${index}`;
            paneSeq += 1;
            const pane: LayoutDoc["nodes"][string] = { kind: "pane", id };
            if (op.size === "fixed") pane.size = 60 + (index % 4) * 40;
            else if (op.size === "fit" || op.size === "fill") pane.size = op.size;
            nodes[id] = pane;
            parent.children.push(id);
          } else {
            const id = `q${index}`;
            const pipe: Pipe = { kind: "pipe", id, flowAxis: op.axis, label: `Group ${index + 1}`, children: [] };
            if (op.size === "fixed") pipe.size = 80 + (index % 3) * 50;
            else if (op.size === "fit" || op.size === "fill") pipe.size = op.size;
            nodes[id] = pipe;
            parent.children.push(id);
            pipes.push(pipe);
          }
        }
        const doc: LayoutDoc = {
          version: "0.1.0",
          layers: [{ id: "L", rootId: "root", activePaneId: paneSeq > 0 ? `p${0}` : null }],
          nodes,
          activeLayerId: "L",
        };
        const targets = pipes.filter((pipe) => pipe.id !== "root");
        if (targets.length === 0) return;
        const target = targets[targetPick % targets.length]!;
        const before = JSON.stringify(doc);
        const sizes = planExpandSizes(doc, target.id, OPTIONS);
        expect(JSON.stringify(doc)).toBe(before);
        expect(planExpandSizes(doc, target.id, OPTIONS)).toEqual(sizes);

        const geometry = computeGeometry(doc, OPTIONS, {}, { sizes });
        for (const box of geometry.byId.values()) {
          expect(Number.isFinite(box.x)).toBe(true);
          expect(Number.isFinite(box.y)).toBe(true);
          expect(box.width).toBeGreaterThanOrEqual(0);
          expect(box.height).toBeGreaterThanOrEqual(0);
        }

        const path = pathOf(doc, target.id);
        const pathSet = new Set(path);
        for (let index = 1; index < path.length; index += 1) {
          const parentId = path[index - 1]!;
          const childId = path[index]!;
          expect(sizes[childId]).toBeDefined();
          const parent = geometry.byId.get(parentId)!;
          const child = geometry.byId.get(childId)!;
          expect(sizes[childId]!).toBeCloseTo(innerFlow(parent), 6);
          expect(flowExtent(child, parent)).toBeCloseTo(innerFlow(parent), 6);
          expect(crossExtent(child, parent)).toBeCloseTo(parentInnerCross(parent), 6);
        }

        // Every edge inside the target subtree is forced to fill its parent.
        const stack = [target.id];
        const seen = new Set<string>();
        while (stack.length > 0) {
          const pipeId = stack.pop()!;
          if (seen.has(pipeId)) continue;
          seen.add(pipeId);
          const pipe = nodes[pipeId];
          if (!pipe || pipe.kind !== "pipe") continue;
          const parentBox = geometry.byId.get(pipeId)!;
          for (const childId of pipe.children) {
            const child = nodes[childId];
            const childBox = geometry.byId.get(childId);
            if (!child || !childBox) continue;
            expect(pathSet.has(childId) || sizes[childId] !== undefined).toBe(true);
            expect(sizes[childId]).toBeDefined();
            expect(sizes[childId]!).toBeCloseTo(innerFlow(parentBox), 6);
            expect(flowExtent(childBox, parentBox)).toBeCloseTo(innerFlow(parentBox), 6);
            if (child.kind === "pipe") stack.push(childId);
          }
        }
        // Geometry remains non-overlapping and inside content tracks.
        for (const layer of geometry.layers) {
          for (const box of layer.pipes) {
            const axis = box.flowAxis!;
            let previousEnd = 0;
            for (const childId of box.childIds) {
              const child = geometry.byId.get(childId)!;
              const start = axis === "x" ? child.x - box.x : child.y - box.y;
              const extent = axis === "x" ? child.width : child.height;
              expect(start).toBeGreaterThanOrEqual(-1e-6);
              expect(start).toBeGreaterThanOrEqual(previousEnd - 1e-6);
              expect(extent).toBeGreaterThanOrEqual(0);
              previousEnd = start + extent;
            }
            const content = axis === "x" ? box.contentWidth : box.contentHeight;
            if (box.childIds.length > 0) {
              expect(previousEnd).toBeLessThanOrEqual(content + 1e-6);
            }
          }
        }
      }),
      { seed: 4242, numRuns: 80 },
    );
  });
});
