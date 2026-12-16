import { describe, expect, test } from "bun:test";
import {
  DIRECTIONS,
  computeGeometry,
  createLayout,
  directionAxis,
  focusCommandFor,
  moveCommandFor,
  movePipeCommandFor,
  neighborPane,
  nextPaneId,
  readingOrder,
  resizeCommandFor,
  type LayoutDoc,
  type LayoutOptions,
} from "../src/index.ts";

const OPTIONS: Partial<LayoutOptions> = {
  viewportWidth: 1000,
  viewportHeight: 700,
  gap: 10,
  padding: 10,
  headerSize: 20,
  minPaneHeight: 50,
  minPaneWidth: 100,
  defaultPaneExtent: 160,
};

/** root(x) → p1(y)[a, b], p2(y)[c, d], g1(y: Editors)[e, f]. */
function navDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pipe", id: "p1", flowAxis: "y", size: 200, children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] },
          { kind: "pipe", id: "p2", flowAxis: "y", size: 200, children: [{ kind: "pane", id: "c" }, { kind: "pane", id: "d" }] },
          {
            kind: "pipe",
            id: "g1",
            flowAxis: "y",
            size: 200,
            label: "Editors",
            color: "teal",
            children: [{ kind: "pane", id: "e" }, { kind: "pane", id: "f" }],
          },
        ],
      },
    }],
  });
}

/** root(x) → outer(y) → [inner(x)[p], sibling(x)[s]]. */
function nestedNodesDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [{
          kind: "pipe",
          id: "outer",
          flowAxis: "y",
          size: 400,
          children: [
            { kind: "pipe", id: "inner", flowAxis: "x", children: [{ kind: "pane", id: "p" }] },
            { kind: "pipe", id: "sibling", flowAxis: "x", children: [{ kind: "pane", id: "s" }] },
          ],
        }],
      },
    }],
  });
}

/** root(x) → col(y) → [g1(x)[e, f], g2(x)[g]]. */
function stackDoc(): LayoutDoc {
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
          size: 300,
          children: [
            { kind: "pipe", id: "g1", flowAxis: "x", label: "Top", children: [{ kind: "pane", id: "e" }, { kind: "pane", id: "f" }] },
            { kind: "pipe", id: "g2", flowAxis: "x", label: "Bottom", children: [{ kind: "pane", id: "g" }] },
          ],
        }],
      },
    }],
  });
}

/** root(x) → pL(y)[iL(x)[la]], pR(y)[iR(x)[ra]]. */
function navNestedDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          {
            kind: "pipe",
            id: "pL",
            flowAxis: "y",
            size: 200,
            children: [{ kind: "pipe", id: "iL", flowAxis: "x", children: [{ kind: "pane", id: "la" }] }],
          },
          {
            kind: "pipe",
            id: "pR",
            flowAxis: "y",
            size: 200,
            children: [{ kind: "pipe", id: "iR", flowAxis: "x", children: [{ kind: "pane", id: "ra" }] }],
          },
        ],
      },
    }],
  });
}

const navGeometry = computeGeometry(navDoc(), OPTIONS);

describe("directions", () => {
  test("DIRECTIONS and directionAxis", () => {
    expect(DIRECTIONS).toEqual(["left", "right", "up", "down"]);
    expect(directionAxis("left")).toBe("x");
    expect(directionAxis("right")).toBe("x");
    expect(directionAxis("up")).toBe("y");
    expect(directionAxis("down")).toBe("y");
  });
});

describe("neighborPane", () => {
  test("moves along the flow axis inside a pipe", () => {
    expect(neighborPane(navGeometry, "a", "down")).toBe("b");
    expect(neighborPane(navGeometry, "b", "up")).toBe("a");
    expect(neighborPane(navGeometry, "c", "down")).toBe("d");
    expect(neighborPane(navGeometry, "d", "up")).toBe("c");
    expect(neighborPane(navGeometry, "e", "down")).toBe("f");
    expect(neighborPane(navGeometry, "f", "up")).toBe("e");
  });

  test("crosses pipes along the root flow axis", () => {
    expect(neighborPane(navGeometry, "a", "right")).toBe("c");
    expect(neighborPane(navGeometry, "c", "left")).toBe("a");
    expect(neighborPane(navGeometry, "d", "left")).toBe("b");
    expect(neighborPane(navGeometry, "e", "left")).toBe("c");
  });

  test("returns null at the edges without wrapping", () => {
    expect(neighborPane(navGeometry, "a", "left")).toBeNull();
    expect(neighborPane(navGeometry, "a", "up")).toBeNull();
    expect(neighborPane(navGeometry, "c", "up")).toBeNull();
    expect(neighborPane(navGeometry, "f", "right")).toBeNull();
    expect(neighborPane(navGeometry, "b", "down")).toBeNull();
    expect(neighborPane(navGeometry, "d", "down")).toBeNull();
  });

  test("prefers candidates that share the origin band", () => {
    // From a, c shares the row and e is farther to the right.
    expect(neighborPane(navGeometry, "a", "right")).toBe("c");
    // Every pane of a pipe group is rendered now.
    expect(navGeometry.byId.has("e")).toBe(true);
    expect(navGeometry.byId.has("f")).toBe(true);
    expect(neighborPane(navGeometry, "e", "left")).toBe("c");
    expect(neighborPane(navGeometry, "unknown", "left")).toBeNull();
  });

  test("works across nested pipes", () => {
    const geometry = computeGeometry(navNestedDoc(), OPTIONS);
    expect(neighborPane(geometry, "la", "right")).toBe("ra");
    expect(neighborPane(geometry, "ra", "left")).toBe("la");
    expect(neighborPane(geometry, "la", "up")).toBeNull();
  });

  test("focusCommandFor wraps neighbourPane", () => {
    expect(focusCommandFor(navGeometry, "a", "right")).toEqual({ type: "focus-pane", paneId: "c" });
    expect(focusCommandFor(navGeometry, "a", "left")).toBeNull();
    expect(focusCommandFor(navGeometry, "unknown", "left")).toBeNull();
  });
});

describe("moveCommandFor", () => {
  const doc = navDoc();

  test("swaps with the neighbour along the owning pipe", () => {
    expect(moveCommandFor(doc, "a", "down")).toEqual({ type: "move-pane", paneId: "a", parentId: "p1", index: 1 });
    expect(moveCommandFor(doc, "b", "up")).toEqual({ type: "move-pane", paneId: "b", parentId: "p1", index: 0 });
    expect(moveCommandFor(doc, "a", "up")).toBeNull();
    expect(moveCommandFor(doc, "b", "down")).toBeNull();
    expect(moveCommandFor(doc, "e", "down")).toEqual({ type: "move-pane", paneId: "e", parentId: "g1", index: 1 });
    expect(moveCommandFor(doc, "f", "up")).toEqual({ type: "move-pane", paneId: "f", parentId: "g1", index: 0 });
  });

  test("joins the neighbouring pipe perpendicular to the ownership", () => {
    expect(moveCommandFor(doc, "a", "right")).toEqual({ type: "move-pane", paneId: "a", parentId: "p2", index: 0 });
    expect(moveCommandFor(doc, "a", "left")).toBeNull();
    expect(moveCommandFor(doc, "d", "right")).toEqual({ type: "move-pane", paneId: "d", parentId: "g1", index: 1 });
    expect(moveCommandFor(doc, "f", "left")).toEqual({ type: "move-pane", paneId: "f", parentId: "p2", index: 1 });
    expect(moveCommandFor(doc, "e", "left")).toEqual({ type: "move-pane", paneId: "e", parentId: "p2", index: 0 });
    expect(moveCommandFor(doc, "e", "right")).toBeNull();
  });

  test("reorders inside a horizontal pipe group and moves between nested groups", () => {
    const stack = stackDoc();
    expect(moveCommandFor(stack, "e", "right")).toEqual({ type: "move-pane", paneId: "e", parentId: "g1", index: 1 });
    expect(moveCommandFor(stack, "f", "left")).toEqual({ type: "move-pane", paneId: "f", parentId: "g1", index: 0 });
    expect(moveCommandFor(stack, "e", "left")).toBeNull();
    expect(moveCommandFor(stack, "f", "right")).toBeNull();

    // Vertical moves leave the horizontal group and join the neighbouring sibling pipe.
    expect(moveCommandFor(stack, "e", "down")).toEqual({ type: "move-pane", paneId: "e", parentId: "g2", index: 0 });
    expect(moveCommandFor(stack, "f", "down")).toEqual({ type: "move-pane", paneId: "f", parentId: "g2", index: 1 });
    expect(moveCommandFor(stack, "g", "up")).toEqual({ type: "move-pane", paneId: "g", parentId: "g1", index: 0 });
    expect(moveCommandFor(stack, "e", "up")).toBeNull();
    expect(moveCommandFor(stack, "g", "down")).toBeNull();
  });

  test("hops between pipes nested inside a flow-axis parent", () => {
    const nested = nestedNodesDoc();
    // p lives in inner (x); its parent outer is y, matching the move axis.
    expect(moveCommandFor(nested, "p", "down")).toEqual({ type: "move-pane", paneId: "p", parentId: "sibling", index: 0 });
    expect(moveCommandFor(nested, "s", "up")).toEqual({ type: "move-pane", paneId: "s", parentId: "inner", index: 0 });
    expect(moveCommandFor(nested, "p", "up")).toBeNull();
  });

  test("returns null for unknown panes and clipped root slots", () => {
    expect(moveCommandFor(doc, "unknown", "left")).toBeNull();
    // Pane directly inside the root pipe has no perpendicular grandparent.
    const rootPane = createLayout({
      layers: [{
        id: "L",
        root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "only" }] },
      }],
    });
    expect(moveCommandFor(rootPane, "only", "down")).toBeNull();
    expect(moveCommandFor(rootPane, "only", "right")).toBeNull();
  });
});

describe("movePipeCommandFor", () => {
  const doc = navDoc();

  test("moves along the parent flow axis", () => {
    expect(movePipeCommandFor(doc, "p1", "right")).toEqual({ type: "move-pipe", pipeId: "p1", parentId: "root", index: 1 });
    expect(movePipeCommandFor(doc, "p2", "left")).toEqual({ type: "move-pipe", pipeId: "p2", parentId: "root", index: 0 });
    expect(movePipeCommandFor(doc, "g1", "left")).toEqual({ type: "move-pipe", pipeId: "g1", parentId: "root", index: 1 });
  });

  test("returns null perpendicular, at edges, and for roots/panes", () => {
    expect(movePipeCommandFor(doc, "p1", "up")).toBeNull();
    expect(movePipeCommandFor(doc, "p1", "left")).toBeNull();
    expect(movePipeCommandFor(doc, "g1", "right")).toBeNull();
    expect(movePipeCommandFor(doc, "root", "right")).toBeNull();
    expect(movePipeCommandFor(doc, "a", "right")).toBeNull();
  });
});

describe("resizeCommandFor", () => {
  test("resizes the slot directly under a pipe", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pipe", id: "col", flowAxis: "y", size: 300, children: [{ kind: "pane", id: "a", size: 200 }, { kind: "pane", id: "b" }] },
            { kind: "pipe", id: "g", flowAxis: "y", size: 240, label: "Group", children: [{ kind: "pane", id: "c", size: 180 }] },
          ],
        },
      }],
    });

    expect(resizeCommandFor(doc, "col", 20)).toEqual({ type: "resize-node", nodeId: "col", size: 320 });
    expect(resizeCommandFor(doc, "a", 20)).toEqual({ type: "resize-node", nodeId: "a", size: 220 });
    // "b" is a fit pane: without geometry its current extent is unknown, so the
    // command is refused instead of collapsing it to the bounds minimum.
    expect(resizeCommandFor(doc, "b", 20)).toBeNull();
    expect(resizeCommandFor(doc, "g", 20)).toEqual({ type: "resize-node", nodeId: "g", size: 260 });
    // A pane with its own numeric size is resized directly.
    expect(resizeCommandFor(doc, "c", 20)).toEqual({ type: "resize-node", nodeId: "c", size: 200 });
  });

  test("falls back to the default pipe extent for unsized pipes", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{ kind: "pipe", id: "col", flowAxis: "y", children: [{ kind: "pane", id: "a" }] }],
        },
      }],
    });
    expect(resizeCommandFor(doc, "col", 10)).toEqual({ type: "resize-node", nodeId: "col", size: 430 });
    // A numeric size is used as the base instead.
    expect(resizeCommandFor(navDoc(), "p1", 10)).toEqual({ type: "resize-node", nodeId: "p1", size: 210 });
  });

  test("returns null for roots, unknown nodes and non-finite deltas", () => {
    const doc = navDoc();
    expect(resizeCommandFor(doc, "root", 10)).toBeNull();
    expect(resizeCommandFor(doc, "missing", 10)).toBeNull();
    expect(resizeCommandFor(doc, "p1", Number.NaN)).toBeNull();
  });
});

describe("readingOrder / nextPaneId", () => {
  const doc = navDoc();

  test("walks panes of the active layer in tree order", () => {
    expect(readingOrder(doc)).toEqual(["a", "b", "c", "d", "e", "f"]);
    const missingLayer: LayoutDoc = { ...doc, activeLayerId: "nope" };
    expect(readingOrder(missingLayer)).toEqual([]);
  });

  test("wraps around and supports arbitrary steps", () => {
    expect(nextPaneId(doc, "a")).toBe("b");
    expect(nextPaneId(doc, "f")).toBe("a");
    expect(nextPaneId(doc, "a", -1)).toBe("f");
    expect(nextPaneId(doc, "d", 2)).toBe("f");
    expect(nextPaneId(doc, "unknown")).toBeNull();
  });
});
