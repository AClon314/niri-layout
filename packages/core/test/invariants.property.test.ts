import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  LAYOUT_VERSION,
  applyCommand,
  computeGeometry,
  isLayerInteractive,
  layerPaneIds,
  repair,
  resolveMaxLengthPx,
  resolvePipeTraits,
  nextPipeLabel,
  pipeHasStrip,
  serialize,
  validate,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutNode,
  type PipeTraitPatch,
  type Layer,
  type Pane,
  type Pipe,
} from "../src/index.ts";

// --- document generator ---------------------------------------------------

interface ShapeOp {
  target: number;
  kind: "pane" | "pipe";
  axis: "x" | "y";
  flow: "scroll" | "tabs";
  count: number;
  sizeMode: "none" | "fixed" | "fit" | "fill";
  size: number;
  label: boolean;
  color: boolean;
}

const shapeOpArb: fc.Arbitrary<ShapeOp> = fc.record({
  target: fc.nat(9),
  kind: fc.constantFrom<ShapeOp["kind"]>("pane", "pipe"),
  axis: fc.constantFrom<ShapeOp["axis"]>("x", "y"),
  flow: fc.constantFrom<ShapeOp["flow"]>("scroll", "tabs"),
  count: fc.nat(2),
  sizeMode: fc.constantFrom<ShapeOp["sizeMode"]>("none", "fixed", "fit", "fill"),
  size: fc.integer({ min: 60, max: 500 }),
  label: fc.boolean(),
  color: fc.boolean(),
});

const shapeArb = fc.array(shapeOpArb, { minLength: 1, maxLength: 8 });

function applySize<T extends LayoutNode>(node: T, op: ShapeOp): T {
  if (op.sizeMode === "fixed") node.size = op.size;
  else if (op.sizeMode === "fit") node.size = "fit";
  else if (op.sizeMode === "fill") node.size = "fill";
  return node;
}

function buildDoc(ops: readonly ShapeOp[]): LayoutDoc {
  const nodes: Record<string, LayoutNode> = {};
  const root: Pipe = { kind: "pipe", id: "root", flowAxis: "x", label: "niri", children: [] };
  nodes.root = root;
  const pipes: Pipe[] = [root];
  let seq = 0;
  let firstPane: string | null = null;

  for (const op of ops) {
    const parent = pipes[op.target % pipes.length]!;
    if (op.kind === "pane") {
      const id = `p${(seq += 1)}`;
      const pane: Pane = applySize({ kind: "pane", id }, op);
      nodes[id] = pane;
      parent.children.push(id);
      firstPane ??= id;
      continue;
    }
    const id = `q${(seq += 1)}`;
    const pipe: Pipe = applySize({ kind: "pipe", id, flowAxis: op.axis, children: [] }, op);
    if (op.flow === "tabs") pipe.flow = "tabs";
    if (op.label) pipe.label = `Group ${seq}`;
    if (op.color) pipe.color = op.count % 2 === 0 ? "teal" : "blue";
    nodes[id] = pipe;
    parent.children.push(id);
    pipes.push(pipe);
  }

  // Every pipe carries a pipeName, like documents produced by createLayout.
  for (const pipe of pipes) {
    if (!pipe.label) pipe.label = nextPipeLabel(nodes);
  }

  const layer: Layer = { id: "L", rootId: "root", activePaneId: firstPane };
  return { version: LAYOUT_VERSION, layers: [layer], nodes, activeLayerId: "L" };
}

// --- command generator ----------------------------------------------------

interface PlanItem {
  op: number;
  a: number;
  b: number;
  c: number;
  flag: boolean;
}

const planItemArb: fc.Arbitrary<PlanItem> = fc.record({
  op: fc.nat(33),
  a: fc.nat(11),
  b: fc.nat(11),
  c: fc.nat(5),
  flag: fc.boolean(),
});

const planArb = fc.array(planItemArb, { minLength: 1, maxLength: 16 });

function pick<T>(items: readonly T[], index: number): T | undefined {
  return items.length === 0 ? undefined : items[index % items.length];
}

function makePane(id: string): Pane {
  return { kind: "pane", id };
}

function commandFor(doc: LayoutDoc, item: PlanItem, fresh: (prefix: string) => string): LayoutCommand {
  const nodeIds = Object.keys(doc.nodes);
  const pipes = nodeIds.filter((id) => doc.nodes[id]!.kind === "pipe");
  const panes = nodeIds.filter((id) => doc.nodes[id]!.kind === "pane");
  const layerIds = doc.layers.map((layer) => layer.id);

  const pipeId = pick(pipes, item.a) ?? "missing";
  const paneId = item.flag ? "missing" : (pick(panes, item.a) ?? "missing");
  const anyNodeId = pick(nodeIds, item.a) ?? "missing";
  const index = item.b - 2;

  switch (item.op % 36) {
    case 0:
      return { type: "insert-pane", pane: makePane(fresh("N")), parentId: pipeId, index };
    case 1:
      return {
        type: "insert-pane",
        pane: makePane(fresh("N")),
        parentId: pick(pipes, item.b) ?? pipeId,
        index,
      };
    case 2:
      return { type: "remove-pane", paneId };
    case 3:
      return { type: "move-pane", paneId, parentId: pipeId, index };
    case 4:
      return {
        type: "move-pane",
        paneId,
        parentId: pick(pipes, item.b) ?? pipeId,
        index,
      };
    case 5:
      return { type: "focus-pane", paneId };
    case 6:
      return { type: "resize-node", nodeId: anyNodeId, size: item.b * 150 - 100 };
    case 7: {
      const size: number | "fit" | "fill" =
        item.c === 0 ? "fit" : item.c === 1 ? "fill" : item.c * 200;
      return { type: "set-node-size", nodeId: anyNodeId, size };
    }
    case 8:
      return { type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "flow", value: item.flag ? "tabs" : "scroll" }] };
    case 9: {
      const id = fresh("NP");
      const children: string[] = [];
      const incoming: Pane[] = [];
      for (let childIndex = 0; childIndex < item.c; childIndex += 1) {
        const childId = fresh("NC");
        children.push(childId);
        incoming.push(makePane(childId));
      }
      // Make some inserts invalid: a child that is not in `panes`.
      if (item.flag && children.length > 0) children.push("ghost");
      const pipe: Pipe = {
        kind: "pipe",
        id,
        flowAxis: item.c % 2 === 0 ? "x" : "y",
        children,
      };
      if (item.flag) pipe.flow = "tabs";
      if (item.c % 3 === 0) pipe.label = "Inserted";
      if (item.c % 4 === 1) pipe.color = "orange";
      return {
        type: "insert-pipe",
        pipe,
        parentId: pipeId,
        index,
        panes: incoming,
      };
    }
    case 10:
      return { type: "remove-pipe", pipeId };
    case 11:
      return { type: "move-pipe", pipeId, parentId: pick(pipes, item.b) ?? "missing", index };
    case 12: {
      const patches: PipeTraitPatch[] = [
        { trait: "label", value: item.flag ? `L${item.b}` : null },
      ];
      if (item.c % 2 === 0) patches.push({ trait: "color", value: `c${item.c}` });
      return { type: "set-pipe-traits", pipeId, patches };
    }
    case 13:
      return item.flag
        ? { type: "set-pipe-traits", pipeId, patches: [{ trait: "label", value: null }] }
        : { type: "set-pipe-traits", pipeId, patches: [{ trait: "color", value: item.c % 3 === 0 ? null : `C${item.c}` }] };
    case 14:
      return {
        type: "set-pipe-traits",
        pipeId,
        patches: [
          { trait: "gap", value: item.flag ? item.b * 4 : null },
          { trait: "stripPosition", value: item.c % 2 === 0 ? "top" : null },
        ],
      };
    case 15:
      return {
        type: "set-pipe-traits",
        pipeId: item.flag ? "missing" : pipeId,
        patches: [{ trait: "maxLength", value: item.c % 3 === 0 ? null : `${(item.b + 1) * 10}%` }],
      };
    case 16: {
      const rootId = fresh("LR");
      const firstId = fresh("LP");
      const secondId = fresh("LP");
      const nodes: Record<string, LayoutNode> = {
        [rootId]: { kind: "pipe", id: rootId, flowAxis: "y", children: [firstId, secondId] },
        [firstId]: makePane(firstId),
        [secondId]: makePane(secondId),
      };
      // Focus may name a pane that lives in another layer: insert-layer must
      // reject it instead of trusting the command.
      const activePaneId =
        item.flag ? (pick(panes, item.c) ?? null) : item.c % 3 === 0 ? firstId : null;
      return {
        type: "insert-layer",
        layer: {
          id: fresh("LY"),
          rootId,
          activePaneId,
          ...(item.c % 2 === 0 ? { visible: false } : {}),
          ...(item.c % 4 === 0 ? { detached: true } : {}),
          ...(item.b % 2 === 0 ? { name: `Layer ${item.a}` } : {}),
          ...(item.c % 3 === 0 ? { opacity: 0.5 } : {}),
          ...(item.c % 5 === 0 ? { pointerEvents: "none" as const } : {}),
          ...(item.b % 3 === 0 ? { world: { x: item.a * 10 - 40, y: item.b * -7 } } : {}),
          ...(item.b % 4 === 0
            ? {
                window: {
                  width: (item.a + 4) * 120,
                  height: (item.b + 4) * 100,
                  ...(item.c === 1 ? { state: "minimized" as const } : {}),
                },
              }
            : {}),
        },
        nodes,
      };
    }
    case 17:
      return { type: "remove-layer", layerId: pick(layerIds, item.a) ?? "missing" };
    case 18:
      return { type: "move-layer", layerId: pick(layerIds, item.a) ?? "missing", index };
    case 19:
      return item.flag
        ? {
            type: "set-layer-visible",
            layerId: pick(layerIds, item.a) ?? "missing",
            visible: item.c % 2 === 0,
          }
        : { type: "focus-layer", layerId: pick(layerIds, item.a) ?? "missing" };
    case 20:
      return {
        type: "set-layer-detached",
        layerId: pick(layerIds, item.a) ?? "missing",
        detached: item.flag,
      };
    case 21:
      return item.flag
        ? { type: "set-pipe-traits", pipeId, patches: [{ trait: "flow", value: "tabs" }] }
        : { type: "set-pipe-traits", pipeId: "no-such-pipe", patches: [{ trait: "flow", value: "tabs" }] };
    case 23:
      return {
        type: "wrap-pane",
        paneId,
        pipe: {
          kind: "pipe",
          id: fresh("WP"),
          flowAxis: item.flag ? "y" : "x",
          children: [],
        },
        parentId: pipeId,
        index,
      };
    case 24: {
      const parentId = pick(pipes, item.a) ?? "missing";
      const parent = doc.nodes[parentId];
      const children = parent?.kind === "pipe" ? parent.children : [];
      const firstId = pick(children, item.b) ?? anyNodeId;
      const secondId = pick(children, item.c) ?? anyNodeId;
      return {
        type: "resize-pair",
        firstId,
        firstSize: item.b * 150 - 100,
        secondId,
        secondSize: item.c * 200 - 100,
      };
    }
    case 25:
      return {
        type: "set-resize-mode",
        mode: item.flag ? "resize" : "extend",
      };
    case 26:
      return { type: "dissolve-pipe", pipeId };
    case 27: {
      const first = pick(panes, item.a) ?? paneId;
      const second = pick(panes, item.b) ?? first;
      return {
        type: "group-panes",
        paneIds: [first, second],
        pipe: {
          kind: "pipe",
          id: fresh("GP"),
          flowAxis: item.flag ? "y" : "x",
          children: [],
        },
        parentId: pipeId,
        index,
      };
    }
    case 28:
      return {
        type: "set-title-double-click",
        mode: item.flag ? "bogus" : item.c % 3 === 0 ? "web" : item.c % 3 === 1 ? "screen" : "niri",
      } as LayoutCommand;
    case 29:
      return { type: "set-pipe-traits", pipeId: item.flag ? "missing" : pipeId, patches: [{ trait: "newPaneType", value: item.b % 3 === 0 ? null : item.c % 2 === 0 ? "graph" : "" }] };
    case 30:
      return {
        type: "set-layer-name",
        layerId: pick(layerIds, item.a) ?? "missing",
        name: item.flag ? null : item.c % 3 === 0 ? "  Named  " : `L${item.b}`,
      };
    case 31: {
      const opacity =
        item.c === 0 ? null : item.c === 1 ? 1 : item.c === 2 ? 0 : item.b / 11;
      return {
        type: "set-layer-opacity",
        layerId: pick(layerIds, item.a) ?? "missing",
        opacity,
      };
    }
    case 32:
      return {
        type: "set-layer-pointer-events",
        layerId: pick(layerIds, item.a) ?? "missing",
        pointerEvents: item.flag ? "auto" : "none",
      };
    case 33: {
      const world =
        item.c === 0
          ? null
          : item.c === 1
            ? { x: 0, y: 0 }
            : { x: item.a * 13 - 20, y: item.b * -7 };
      return {
        type: "set-layer-world",
        layerId: pick(layerIds, item.a) ?? "missing",
        world,
      };
    }
    case 34: {
      const window =
        item.flag
          ? null
          : {
              width: (item.a + 4) * 120,
              height: (item.b + 4) * 100,
              ...(item.c === 0
                ? { state: "minimized" as const }
                : item.c === 1
                  ? { state: "maximized" as const }
                  : {}),
            };
      return {
        type: "set-layer-window",
        layerId: pick(layerIds, item.b) ?? "missing",
        window,
      };
    }
    case 35: {
      const state =
        item.flag
          ? "normal"
          : item.c % 2 === 0
            ? "minimized"
            : "maximized";
      return {
        type: "set-layer-window-state",
        layerId: pick(layerIds, item.a) ?? "missing",
        state,
      };
    }
    default:
      return {
        type: "focus-pane",
        paneId: item.flag ? "missing" : (pick(panes, item.b) ?? "missing"),
      };
  }
}

// --- invariants -----------------------------------------------------------

const GEOMETRY_OPTIONS = { viewportWidth: 1400, viewportHeight: 900, gap: 8, padding: 8 };

function assertTree(doc: LayoutDoc): void {
  const layerIds = doc.layers.map((layer) => layer.id);
  expect(new Set(layerIds).size).toBe(layerIds.length);
  expect(layerIds).toContain(doc.activeLayerId);
  expect(doc.layers.length).toBeGreaterThanOrEqual(1);
  expect(doc.layers.some(isLayerInteractive)).toBe(true);
  const activeLayer = doc.layers.find((layer) => layer.id === doc.activeLayerId);
  expect(activeLayer?.visible).not.toBe(false);
  expect(activeLayer?.detached).not.toBe(true);
  expect(activeLayer?.pointerEvents).not.toBe("none");
  expect(activeLayer?.window?.state).not.toBe("minimized");

  const visited = new Set<string>();

  for (const layer of doc.layers) {
    const onStack = new Set<string>();
    const walk = (id: string): void => {
      expect(onStack.has(id)).toBe(false); // cycle
      expect(visited.has(id)).toBe(false); // placed twice
      const node = doc.nodes[id];
      expect(node).toBeDefined();
      expect(node!.kind === "pipe" || node!.kind === "pane").toBe(true);
      onStack.add(id);

      if (node!.kind === "pipe") {
        for (const childId of node!.children) {
          expect(doc.nodes[childId]).toBeDefined();
          walk(childId);
        }
      }

      onStack.delete(id);
      visited.add(id);
    };

    const root = doc.nodes[layer.rootId];
    expect(root?.kind).toBe("pipe");
    walk(layer.rootId);

    const panes = layerPaneIds(doc, layer.id);
    if (layer.activePaneId !== null) {
      expect(panes).toContain(layer.activePaneId);
    }
    if (panes.length > 0) {
      expect(layer.activePaneId).not.toBeNull();
    } else {
      expect(layer.activePaneId).toBeNull();
    }
  }

  // Every node is reachable from some layer (no detached leftovers), and ids
  // are self-consistent.
  expect(new Set(Object.keys(doc.nodes))).toEqual(visited);
  for (const [key, node] of Object.entries(doc.nodes)) {
    expect(node.id).toBe(key);
  }

  // The whole document is valid (including "no detached panes").
  expect(validate(doc).errors).toEqual([]);
}

function assertGeometry(doc: LayoutDoc): void {
  const geometry = computeGeometry(doc, GEOMETRY_OPTIONS);
  const options = geometry.options;
  expect(geometry.layers).toHaveLength(doc.layers.length);

  // Every node in the tree is rendered in v0.1.0.
  const renderable = new Set(Object.keys(doc.nodes));
  expect(geometry.byId.size).toBe(renderable.size);
  for (const id of renderable) expect(geometry.byId.has(id)).toBe(true);

  for (const layer of geometry.layers) {
    for (const value of [
      layer.frame.x,
      layer.frame.y,
      layer.frame.width,
      layer.frame.height,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(new Set(layer.boxes.map((box) => box.id)).size).toBe(layer.boxes.length);
    expect(geometry.byId.size).toBe(geometry.layers.reduce((sum, item) => sum + item.boxes.length, 0));

    for (const box of layer.boxes) {
      for (const value of [box.x, box.y, box.width, box.height, box.contentWidth, box.contentHeight]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      if (box.hidden) {
        expect(box.width).toBe(0);
        expect(box.height).toBe(0);
        expect(box.contentWidth).toBe(0);
        expect(box.contentHeight).toBe(0);
        continue;
      }
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      if (box.kind === "pipe") {
        const node = doc.nodes[box.id];
        expect(node?.kind).toBe("pipe");
        if (node?.kind !== "pipe") throw new Error("unreachable");
        const isRoot = layer.root.id === box.id;
        const docLayer = doc.layers.find((item) => item.id === layer.layerId);
        const hasStrip =
          pipeHasStrip(node, isRoot) || Boolean(isRoot && docLayer?.window);
        const side = box.stripPosition;
        expect(box.stripHeight).toBe(
          hasStrip && (side === "top" || side === "bottom") ? options.headerSize : 0,
        );
        expect(box.stripWidth).toBe(
          hasStrip && (side === "left" || side === "right") ? options.headerSize : 0,
        );
        expect(box.label).toBe(node.label);
        expect(box.color).toBe(node.color);
        const innerWidth = box.inner.width;
        const innerHeight = box.inner.height;
        const axis = box.flowAxis!;
        if (axis === "x") {
          expect(box.contentHeight).toBeCloseTo(innerHeight, 6);
          expect(box.contentWidth).toBeGreaterThanOrEqual(innerWidth - 1e-6);
          expect(box.overflowX).toBe(box.contentWidth > innerWidth + 0.5);
          expect(box.overflowY).toBe(false);
        } else {
          expect(box.contentWidth).toBeCloseTo(innerWidth, 6);
          expect(box.contentHeight).toBeGreaterThanOrEqual(innerHeight - 1e-6);
          expect(box.overflowY).toBe(box.contentHeight > innerHeight + 0.5);
          expect(box.overflowX).toBe(false);
        }
      } else {
        // Panes report their body track as the content box.
        expect(box.contentWidth).toBe(box.width);
        expect(box.contentHeight).toBe(box.body!.height);
        expect(box.stripHeight).toBe(0);
      }
    }

    const root = layer.root;
    expect(layer.contentWidth).toBe(root.contentWidth);
    expect(layer.contentHeight).toBe(root.contentHeight);
    // maxScroll = max(0, content - inner), and overflow flags agree with it.
    if (root.flowAxis === "x") {
      expect(root.overflowX).toBe(root.contentWidth > root.width + 0.5);
      expect(root.overflowY).toBe(false);
      expect(layer.overflowX).toBe(root.overflowX);
      expect(layer.overflowY).toBe(false);
      expect(Math.max(0, root.contentWidth - root.width)).toBeGreaterThanOrEqual(0);
    } else {
      expect(root.overflowY).toBe(root.contentHeight > root.height + 0.5);
      expect(root.overflowX).toBe(false);
      expect(layer.overflowY).toBe(root.overflowY);
      expect(layer.overflowX).toBe(false);
    }

    // Per-pipe layout rules.
    for (const box of layer.pipes) {
      if (box.hidden) continue;
      const children = box.childIds
        .map((childId) => geometry.byId.get(childId))
        .filter((child): child is NonNullable<typeof child> => child !== undefined);
      const axis = box.flowAxis!;
      const innerWidth = box.inner.width;
      const innerHeight = box.inner.height;
      const content = axis === "x" ? box.contentWidth : box.contentHeight;
      const expectedPipe = doc.nodes[box.id];
      if (expectedPipe?.kind === "pipe") {
        expect(children.map((child) => child.id)).toEqual(
          expectedPipe.children.filter((childId) => Boolean(doc.nodes[childId])),
        );
      }
      const tabsTraits = expectedPipe?.kind === "pipe" ? resolvePipeTraits(doc, box.id) : null;
      const tabs = tabsTraits?.flow === "tabs";
      if (tabs && tabsTraits) {
        // Tabs mode: active child fills the whole inner box unless maxLength /
        // minLength narrow it; the rest are zero-size hidden placeholders.
        expect(box.contentWidth).toBeCloseTo(innerWidth, 6);
        expect(box.contentHeight).toBeCloseTo(innerHeight, 6);
        const flowExtent = axis === "x" ? innerWidth : innerHeight;
        const maxExtent = resolveMaxLengthPx(tabsTraits.maxLength, flowExtent, options, box.inner);
        const minTrait =
          tabsTraits.minLength === null
            ? 0
            : resolveMaxLengthPx(tabsTraits.minLength, flowExtent, options, box.inner);
        let expectedExtent = Math.min(flowExtent, maxExtent);
        if (Number.isFinite(maxExtent) && maxExtent < flowExtent) {
          expectedExtent = Math.max(minTrait, maxExtent);
        } else {
          expectedExtent = Math.max(minTrait, expectedExtent);
        }
        const visible = children.filter((child) => !child.hidden);
        expect(visible.length).toBeLessThanOrEqual(1);
        for (const child of children) {
          if (child.hidden) {
            expect(child.width).toBe(0);
            expect(child.height).toBe(0);
            continue;
          }
          if (axis === "x") {
            expect(child.width).toBeCloseTo(expectedExtent, 6);
            expect(child.height).toBeGreaterThan(0);
            expect(child.height).toBeLessThanOrEqual(innerHeight + 1e-6);
          } else {
            expect(child.height).toBeCloseTo(expectedExtent, 6);
            expect(child.width).toBeGreaterThan(0);
            expect(child.width).toBeLessThanOrEqual(innerWidth + 1e-6);
          }
          expect(child.x).toBeCloseTo(box.inner.x, 6);
          expect(child.y).toBeCloseTo(box.inner.y, 6);
        }
        continue;
      }
      expect(children.every((child) => !child.hidden)).toBe(true);

      let previousEnd = 0;
      for (const child of children) {
        const start = axis === "x" ? child.x - box.inner.x : child.y - box.inner.y;
        const extent = axis === "x" ? child.width : child.height;
        // Inside the content track and not overlapping the previous sibling.
        expect(start).toBeGreaterThanOrEqual(-1e-6);
        expect(start).toBeGreaterThanOrEqual(previousEnd - 1e-6);
        expect(start + extent).toBeLessThanOrEqual(content + 1e-6);
        previousEnd = start + extent;

        // The perpendicular axis is independently sizable (default 100cqmin /
        // fill), never forced to stretch full, and stays inside the box.
        if (axis === "x") {
          expect(child.height).toBeGreaterThan(0);
          expect(child.height).toBeLessThanOrEqual(innerHeight + 1e-6);
          expect(child.y).toBeGreaterThanOrEqual(box.inner.y - 1e-6);
          expect(child.y + child.height).toBeLessThanOrEqual(box.inner.y + innerHeight + 1e-6);
        } else {
          expect(child.width).toBeGreaterThan(0);
          expect(child.width).toBeLessThanOrEqual(innerWidth + 1e-6);
          expect(child.x).toBeGreaterThanOrEqual(box.inner.x - 1e-6);
          expect(child.x + child.width).toBeLessThanOrEqual(box.inner.x + innerWidth + 1e-6);
        }

        if (child.kind === "pane") {
          const body = child.body!;
          expect(body.height).toBeLessThanOrEqual(child.height + 1e-6);
          expect(body.height).toBeGreaterThanOrEqual(0);
        }
      }
    }

    for (const pane of layer.panes) {
      expect(pane.flowAxis).toBeNull();
      expect(pane.body).toBeDefined();
    }
  }
}

function assertDoc(doc: LayoutDoc): void {
  assertTree(doc);
  const text = serialize(doc);
  expect(serialize(repair(JSON.parse(text)))).toBe(text);
  assertGeometry(doc);
}

// --- properties -----------------------------------------------------------

describe("document invariants under random command sequences", () => {
  test("structural invariants hold after every step (seed A)", () => {
    fc.assert(
      fc.property(shapeArb, planArb, (shape, plan) => {
        let doc = buildDoc(shape);
        assertDoc(doc);

        let seq = 0;
        const fresh = (prefix: string): string => `${prefix}${(seq += 1)}`;

        for (const item of plan) {
          const command = commandFor(doc, item, fresh);
          const snapshot = JSON.stringify(doc);
          const next = applyCommand(doc, command);
          // `applyCommand` is pure: the input document is never mutated.
          expect(JSON.stringify(doc)).toBe(snapshot);
          doc = next;
          assertDoc(doc);
        }
      }),
      { numRuns: 80, seed: 20241214 },
    );
  });

  test("structural invariants hold after every step (seed B)", () => {
    fc.assert(
      fc.property(shapeArb, planArb, (shape, plan) => {
        let doc = buildDoc(shape);
        let seq = 10000;
        const fresh = (prefix: string): string => `${prefix}${(seq += 1)}`;
        for (const item of plan) {
          const command = commandFor(doc, item, fresh);
          doc = applyCommand(doc, command);
          assertDoc(doc);
        }
      }),
      { numRuns: 50, seed: 7717 },
    );
  });

  test("repair(serialize(doc)) is stable for generated docs", () => {
    fc.assert(
      fc.property(shapeArb, (shape) => {
        const doc = buildDoc(shape);
        const text = serialize(doc);
        expect(serialize(repair(text))).toBe(text);
      }),
      { numRuns: 30, seed: 99 },
    );
  });
});
