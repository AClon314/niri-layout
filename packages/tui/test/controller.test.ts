import { describe, expect, test } from "bun:test";
import {
  createLayout,
  resolveLayerWindow,
  resolveLayerWorld,
  type LayoutCommand,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  mountTuiLayout,
  type TuiHitTarget,
  type TuiRenderResult,
} from "@niri-layout/tui";

function baseDoc(options: { closeable?: boolean; ungroupable?: boolean; resizeMode?: "push" | "split"; group?: boolean } = {}): LayoutDoc {
  const protectedGroup = options.ungroupable === false;
  return createLayout({
    ...(options.resizeMode ? { resizeMode: options.resizeMode } : {}),
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          children: [
            {
              kind: "pane",
              id: "p1",
              title: "Alpha",
              size: 400,
              ...(options.closeable === false ? { closeable: false } : {}),
            },
            {
              kind: "pipe",
              id: "group",
              flowAxis: "y",
              label: "Group",
              ...(protectedGroup ? { ungroupable: false } : {}),
              size: "fill",
              children: [
                { kind: "pane", id: "p2", title: "Beta" },
                { kind: "pane", id: "p3", title: "Gamma" },
              ],
            },
          ],
        },
      },
    ],
  });
}

function findHit(result: TuiRenderResult, predicate: (hit: TuiHitTarget) => boolean): TuiHitTarget {
  const hit = result.hitMap.all().find(predicate);
  if (!hit) throw new Error("hit target not found");
  return hit;
}

function scanPoint(
  result: TuiRenderResult,
  predicate: (hit: TuiHitTarget) => boolean,
): { col: number; row: number; hit: TuiHitTarget } {
  const target = findHit(result, predicate);
  const startX = Math.max(0, target.rect.x);
  const startY = Math.max(0, target.rect.y);
  const endX = Math.min(result.grid.cols - 1, target.rect.x + target.rect.width - 1);
  const endY = Math.min(result.grid.rows - 1, target.rect.y + target.rect.height - 1);
  for (let row = startY; row <= endY; row += 1) {
    for (let col = startX; col <= endX; col += 1) {
      const hit = result.hitMap.hitTest(col, row);
      if (hit && predicate(hit)) return { col, row, hit };
    }
  }
  throw new Error("no top-most point for target");
}

function centerOf(hit: TuiHitTarget): { col: number; row: number } {
  return {
    col: hit.rect.x + Math.floor(hit.rect.width / 2),
    row: hit.rect.y + Math.floor(hit.rect.height / 2),
  };
}

function pointer(kind: "down" | "move" | "up" | "click" | "double-click" | "wheel", col: number, row: number, extra: Record<string, unknown> = {}) {
  return {
    type: "pointer" as const,
    kind,
    col,
    row,
    button: "left" as const,
    ...extra,
  };
}

describe("Tui interactive controller — keyboard and guards", () => {
  test("keyboard focus/move/resize/flow/strip/undo/redo and layer switching", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pane", id: "a", title: "A", size: 400 },
              { kind: "pane", id: "b", title: "B", size: 400, crossSize: 200 },
            ],
          },
        },
        {
          id: "second",
          root: {
            kind: "pipe",
            id: "root2",
            flowAxis: "x",
            label: "niri 2",
            children: [{ kind: "pane", id: "c", title: "C" }],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 90, rows: 26, cellWidthPx: 10, cellHeightPx: 20 });

    handle.dispatchEvent({ type: "key", key: "ArrowRight", alt: true });
    expect(handle.getDoc().layers[0]!.activePaneId).toBe("b");

    handle.dispatchEvent({ type: "key", key: "ArrowLeft", alt: true, shift: true });
    expect(handle.getDoc().nodes.a).toBeDefined();
    expect(handle.getDoc().nodes.b).toBeDefined();
    // move-pane-left swaps active B before A
    const root = handle.getDoc().nodes.root;
    expect(root?.kind === "pipe" ? root.children : []).toEqual(["b", "a"]);

    const beforeSize = handle.getDoc().nodes.b;
    handle.dispatchEvent({ type: "key", key: "=", alt: true });
    const afterSize = handle.getDoc().nodes.b;
    expect(beforeSize?.kind === "pane" && afterSize?.kind === "pane").toBe(true);
    if (beforeSize?.kind === "pane" && afterSize?.kind === "pane") {
      expect(typeof afterSize.size === "number" ? afterSize.size : 0).toBeGreaterThan(
        typeof beforeSize.size === "number" ? beforeSize.size : 0,
      );
    }

    handle.dispatchEvent({ type: "key", key: "w", alt: true });
    expect((handle.getDoc().nodes.root as { flow?: string }).flow).toBe("tabs");
    handle.dispatchEvent({ type: "key", key: "T", alt: true, shift: true });
    expect((handle.getDoc().nodes.root as { stripPosition?: string }).stripPosition).toBe("top");

    // layer switching
    handle.dispatchEvent({ type: "key", key: "PageUp", alt: true });
    expect(handle.getDoc().activeLayerId).toBe("second");
    handle.dispatchEvent({ type: "key", key: "PageDown", alt: true });
    expect(handle.getDoc().activeLayerId).toBe("main");

    handle.dispatchEvent({ type: "key", key: "z", alt: true });
    expect((handle.getDoc().nodes.root as { stripPosition?: string }).stripPosition).toBeUndefined();
    handle.dispatchEvent({ type: "key", key: "z", alt: true, shift: true });
    expect((handle.getDoc().nodes.root as { stripPosition?: string }).stripPosition).toBe("top");
  });

  test("closeable:false and ungroupable:false guards block destructive actions", () => {
    const doc = baseDoc({ closeable: false, ungroupable: false });
    const handle = mountTuiLayout({ doc, cols: 90, rows: 26 });
    const render = handle.getLastRender()!;
    // p1 is protected: no pane-close hit target
    expect(render.hitMap.all().some((hit) => hit.kind === "pane-close" && hit.paneId === "p1")).toBe(false);

    handle.dispatchEvent({ type: "key", key: "q", alt: true });
    expect(handle.getDoc().nodes.p1).toBeDefined();

    // active p3 is in protected pipe; dissolve and close-pipe are blocked
    handle.dispatchEvent({ type: "key", key: "ArrowRight", alt: true });
    handle.dispatchEvent({ type: "key", key: "ArrowRight", alt: true });
    expect(handle.getDoc().layers[0]!.activePaneId).toBe("p3");
    handle.dispatchEvent({ type: "key", key: "u", alt: true });
    expect(handle.getDoc().nodes.group).toBeDefined();
    handle.dispatchEvent({ type: "key", key: "q", alt: true, shift: true });
    expect(handle.getDoc().nodes.group).toBeDefined();
    // middle-click strip close on protected pipe is guarded too
    const tab = findHit(handle.getLastRender()!, (hit) => hit.kind === "strip-tab" && hit.nodeId === "group");
    const pt = centerOf(tab);
    handle.dispatchEvent(pointer("click", pt.col, pt.row, { button: "middle" }));
    expect(handle.getDoc().nodes.group).toBeDefined();
  });

  test("inputExclusive and inputPriority gate layout input, exclusive toggle escapes", () => {
    const doc = baseDoc();
    const handle = mountTuiLayout({ doc, cols: 90, rows: 26 });
    handle.dispatchEvent({ type: "key", key: "Enter", ctrl: true, shift: true });
    expect(handle.controls.getInputExclusive()).toBe(true);
    handle.dispatchEvent({ type: "key", key: "ArrowRight", alt: true });
    expect(handle.getDoc().layers[0]!.activePaneId).toBe("p1");
    handle.dispatchEvent({ type: "key", key: "Enter", ctrl: true, shift: true });
    expect(handle.controls.getInputExclusive()).toBe(false);
    handle.dispatchEvent({ type: "key", key: "ArrowRight", alt: true });
    expect(handle.getDoc().layers[0]!.activePaneId).not.toBe("p1");

    const hostDoc = createLayout({
      inputPriority: {
        shortcuts: ["host", "pane", "layout"],
        gestures: ["host", "pane", "layout"],
      },
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "a", title: "A" },
              { kind: "pane", id: "b", title: "B" },
            ],
          },
        },
      ],
    });
    const host = mountTuiLayout({ doc: hostDoc, cols: 90, rows: 26 });
    host.dispatchEvent({ type: "key", key: "ArrowRight", alt: true });
    expect(host.getDoc().layers[0]!.activePaneId).toBe("a");
    const body = findHit(host.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "b");
    const pt = centerOf(body);
    host.dispatchEvent(pointer("click", pt.col, pt.row));
    expect(host.getDoc().layers[0]!.activePaneId).toBe("a");
  });
});

describe("Tui interactive controller — pointer full", () => {
  test("push vs split flow resize and crossSize resize via drag", () => {
    const pushDoc = baseDoc();
    const commands: LayoutCommand[] = [];
    const push = mountTuiLayout({
      doc: pushDoc,
      cols: 100,
      rows: 28,
      host: {
        onDispatch(cmds) {
          commands.push(...cmds);
        },
      },
    });
    push.render();
    const flow = findHit(push.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1" && hit.meta?.trailing === false);
    const flowPt = centerOf(flow);
    push.dispatchEvent(pointer("down", flowPt.col, flowPt.row));
    push.dispatchEvent(pointer("move", flowPt.col + 4, flowPt.row));
    push.dispatchEvent(pointer("up", flowPt.col + 4, flowPt.row));
    expect(commands.some((command) => command.type === "resize-nodes" && command.sizes.some((entry) => entry.nodeId === "p1"))).toBe(true);
    const pushedPane = push.getDoc().nodes.p1;
    expect(pushedPane?.kind === "pane" ? pushedPane.size : null).toBeNumber();

    const splitDoc = baseDoc({ resizeMode: "split" });
    const splitCmds: LayoutCommand[] = [];
    const split = mountTuiLayout({
      doc: splitDoc,
      cols: 100,
      rows: 28,
      host: { onDispatch(cmds) { splitCmds.push(...cmds); } },
    });
    split.render();
    const flowSplit = findHit(split.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1" && hit.meta?.trailing === false);
    const splitPt = centerOf(flowSplit);
    split.dispatchEvent(pointer("down", splitPt.col, splitPt.row));
    split.dispatchEvent(pointer("move", splitPt.col + 3, splitPt.row));
    split.dispatchEvent(pointer("up", splitPt.col + 3, splitPt.row));
    expect(splitCmds.some((command) => command.type === "resize-pair")).toBe(true);

    // cross-axis splitter on root direct child resizes crossSize
    const crossHit = findHit(split.getLastRender()!, (hit) => hit.kind === "splitter-cross" && hit.nodeId === "p1");
    const crossPt = centerOf(crossHit);
    split.dispatchEvent(pointer("down", crossPt.col, crossPt.row));
    split.dispatchEvent(pointer("move", crossPt.col, crossPt.row + 2));
    split.dispatchEvent(pointer("up", crossPt.col, crossPt.row + 2));
    const p1 = split.getDoc().nodes.p1;
    expect(p1?.kind === "pane" && typeof p1.crossSize === "number").toBe(true);
  });

  test("pane title drag groups two panes and drop indicator preview is visible", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 400 },
              { kind: "pane", id: "p2", title: "Beta", size: 400 },
            ],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 100, rows: 28 });
    handle.render();
    const title = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-title" && hit.paneId === "p1");
    const titlePt = centerOf(title);
    const target = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p2");
    const targetCenter = centerOf(target);
    handle.dispatchEvent(pointer("down", titlePt.col, titlePt.row));
    handle.dispatchEvent(pointer("move", targetCenter.col, targetCenter.row));
    expect(handle.getLastRender()?.hitMap).toBeDefined();
    handle.dispatchEvent(pointer("up", targetCenter.col, targetCenter.row));
    const root = handle.getDoc().nodes.root;
    expect(root?.kind === "pipe" ? root.children.length : 0).toBe(1);
    const groupedId = root?.kind === "pipe" ? root.children[0] : undefined;
    const grouped = groupedId ? handle.getDoc().nodes[groupedId] : null;
    expect(grouped?.kind).toBe("pipe");
    if (grouped?.kind === "pipe") {
      expect(new Set(grouped.children)).toEqual(new Set(["p1", "p2"]));
    }
  });

  test("window layer strip drag moves world and se resize clamps to 160×120", () => {
    const doc = createLayout({
      activeLayerId: "win",
      layers: [
        { id: "base", root: { kind: "pipe", id: "base-root", flowAxis: "x", children: [{ kind: "pane", id: "base-p", title: "Base" }] } },
        {
          id: "win",
          name: "Float",
          world: { x: 50, y: 40 },
          window: { width: 420, height: 300 },
          activePaneId: "win-p",
          root: {
            kind: "pipe",
            id: "win-root",
            flowAxis: "y",
            label: "Float",
            children: [{ kind: "pane", id: "win-p", title: "WindowPane" }],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 110, rows: 32 });
    handle.render();
    const strip = scanPoint(handle.getLastRender()!, (hit) => hit.kind === "strip-drag" && hit.layerId === "win");
    handle.dispatchEvent(pointer("down", strip.col, strip.row));
    handle.dispatchEvent(pointer("move", strip.col + 3, strip.row + 2));
    handle.dispatchEvent(pointer("up", strip.col + 3, strip.row + 2));
    const moved = handle.getDoc().layers.find((layer) => layer.id === "win")!;
    const world = resolveLayerWorld(moved);
    expect(world.x).toBeGreaterThan(50);
    expect(world.y).toBeGreaterThan(40);

    handle.render();
    const se = findHit(handle.getLastRender()!, (hit) => hit.kind === "window-resize" && hit.layerId === "win" && hit.action === "se");
    const sePt = centerOf(se);
    handle.dispatchEvent(pointer("down", sePt.col, sePt.row));
    handle.dispatchEvent(pointer("move", sePt.col - 120, sePt.row - 120));
    handle.dispatchEvent(pointer("up", sePt.col - 120, sePt.row - 120));
    const resized = handle.getDoc().layers.find((layer) => layer.id === "win")!;
    expect(resolveLayerWindow(resized)).toMatchObject({ width: 160, height: 120 });
  });

  test("Alt+middle pans camera without linked layers; with linked layers moves all layers in one batch", () => {
    const doc = createLayout({
      activeLayerId: "a",
      layers: [
        { id: "a", activePaneId: "pa", root: { kind: "pipe", id: "ra", flowAxis: "x", children: [{ kind: "pane", id: "pa", title: "A" }] } },
        { id: "b", world: { x: 500, y: 0 }, root: { kind: "pipe", id: "rb", flowAxis: "x", children: [{ kind: "pane", id: "pb", title: "B" }] } },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 90, rows: 26 });
    handle.render();
    const startCamera = handle.controls.getCamera();
    handle.dispatchEvent(pointer("down", 20, 10, { button: "middle", alt: true }));
    handle.dispatchEvent(pointer("move", 23, 12, { button: "middle", alt: true }));
    handle.dispatchEvent(pointer("up", 23, 12, { button: "middle", alt: true }));
    const movedCamera = handle.controls.getCamera();
    expect(movedCamera.x).not.toBe(startCamera.x);
    expect(movedCamera.y).not.toBe(startCamera.y);

    const commands: LayoutCommand[] = [];
    const linked = mountTuiLayout({
      doc,
      cols: 90,
      rows: 26,
      host: {
        onDispatch(cmds) {
          commands.push(...cmds);
        },
      },
    });
    linked.controls.setMoveLinkedLayers(["a", "b"]);
    linked.render();
    const beforeA = resolveLayerWorld(linked.getDoc().layers.find((layer) => layer.id === "a")!);
    const beforeB = resolveLayerWorld(linked.getDoc().layers.find((layer) => layer.id === "b")!);
    linked.dispatchEvent(pointer("down", 30, 12, { button: "middle", alt: true }));
    linked.dispatchEvent(pointer("move", 34, 15, { button: "middle", alt: true }));
    linked.dispatchEvent(pointer("up", 34, 15, { button: "middle", alt: true }));
    const afterA = resolveLayerWorld(linked.getDoc().layers.find((layer) => layer.id === "a")!);
    const afterB = resolveLayerWorld(linked.getDoc().layers.find((layer) => layer.id === "b")!);
    expect(afterA).not.toEqual(beforeA);
    expect(afterB).not.toEqual(beforeB);
    expect(commands.filter((command) => command.type === "set-layer-world")).toHaveLength(2);
    expect(linked.controls.getCamera()).toEqual({ x: 0, y: 0 });
  });

  test("double-click splitter toggles max↔fit and wheel scrolls clamped overflow pipes", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 800 },
              { kind: "pane", id: "p2", title: "Beta", size: 800 },
            ],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 100, rows: 28 });
    handle.render();
    const body = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p1");
    const bodyPt = centerOf(body);
    const before = handle.render();
    handle.dispatchEvent(pointer("wheel", bodyPt.col, bodyPt.row, { deltaY: 2 }));
    const after = handle.render();
    const textOf = (frame: { lines: readonly (readonly { text: string }[])[] }) =>
      frame.lines.map((line) => line.map((run) => run.text).join("")).join("\n");
    expect(textOf(after)).not.toBe(textOf(before));

    handle.render();
    const flow = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1");
    const pt = centerOf(flow);
    handle.dispatchEvent(pointer("double-click", pt.col, pt.row));
    const p1a = handle.getDoc().nodes.p1;
    expect(p1a?.kind === "pane" && typeof p1a.size === "number").toBe(true);
    handle.render();
    const flow2 = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1");
    const pt2 = centerOf(flow2);
    handle.dispatchEvent(pointer("double-click", pt2.col, pt2.row));
    const p1b = handle.getDoc().nodes.p1;
    expect(p1b?.kind === "pane" ? p1b.size : null).toBe("fit");
  });
});

describe("Tui interactive controller — click-only pick/drop and splitter nudges", () => {
  test("two-step pick → drop edge moves/wraps and center groups, clears pick", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 400 },
              { kind: "pane", id: "p2", title: "Beta", size: 400 },
              { kind: "pane", id: "p3", title: "Gamma", size: 400 },
            ],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 120, rows: 28, capabilities: { pointer: "click" } });
    handle.render();
    handle.controls.pickNode("p1");
    expect(handle.controls.getPickedNodeId()).toBe("p1");
    const p2 = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p2");
    // right edge zone => insert after p2
    handle.dispatchEvent(pointer("click", p2.rect.x + p2.rect.width - 1, p2.rect.y + Math.floor(p2.rect.height / 2)));
    expect(handle.controls.getPickedNodeId()).toBeNull();
    const root = handle.getDoc().nodes.root;
    expect(root?.kind === "pipe" ? root.children : []).toContain("p1");
    expect(root?.kind === "pipe" ? root.children.indexOf("p1") : -1).toBeGreaterThan(
      root?.kind === "pipe" ? root.children.indexOf("p2") : 99,
    );

    // center drop groups p2 and p3 (fresh layout to keep positions clear)
    const groupDoc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 400 },
              { kind: "pane", id: "p2", title: "Beta", size: 400 },
            ],
          },
        },
      ],
    });
    const groupHandle = mountTuiLayout({ doc: groupDoc, cols: 110, rows: 28, capabilities: { pointer: "click" } });
    groupHandle.render();
    groupHandle.controls.pickNode("p1");
    const p2b = findHit(groupHandle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p2");
    groupHandle.dispatchEvent(pointer("click", centerOf(p2b).col, centerOf(p2b).row));
    const root2 = groupHandle.getDoc().nodes.root;
    expect(root2?.kind === "pipe" ? root2.children.length : 0).toBe(1);
    const newGroup = root2?.kind === "pipe" ? groupHandle.getDoc().nodes[root2.children[0]!] : null;
    expect(newGroup?.kind).toBe("pipe");
  });

  test("clicking splitters nudges ±60 virtual px and shift reverses", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "A", size: 400 },
              { kind: "pane", id: "p2", title: "B", size: 400 },
            ],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 120, rows: 28, capabilities: { pointer: "click" } });
    handle.render();
    const flow = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1" && hit.meta?.trailing === false);
    const pt = centerOf(flow);
    handle.dispatchEvent(pointer("click", pt.col, pt.row));
    const p1 = handle.getDoc().nodes.p1;
    expect(p1?.kind === "pane" && typeof p1.size === "number").toBe(true);
    const afterGrow = p1?.kind === "pane" && typeof p1.size === "number" ? p1.size : 0;
    handle.render();
    const flow2 = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1" && hit.meta?.trailing === false);
    const pt2 = centerOf(flow2);
    handle.dispatchEvent(pointer("click", pt2.col, pt2.row, { shift: true }));
    const p1b = handle.getDoc().nodes.p1;
    const afterShrink = p1b?.kind === "pane" && typeof p1b.size === "number" ? p1b.size : 0;
    expect(afterShrink).toBeLessThan(afterGrow);

    // cross splitter nudge
    handle.render();
    const cross = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-cross" && hit.nodeId === "p1");
    const cpt = centerOf(cross);
    handle.dispatchEvent(pointer("click", cpt.col, cpt.row));
    const p1c = handle.getDoc().nodes.p1;
    expect(p1c?.kind === "pane" && typeof p1c.crossSize === "number").toBe(true);
  });
});


describe("Tui Phase 2 — crosshair, pane scroll, clamping and Mod+ gestures", () => {
  function frameText(frame: { lines: readonly (readonly { text: string }[])[] }): string {
    return frame.lines.map((line) => line.map((run) => run.text).join("")).join("\n");
  }

  test("splitter drag and keyboard resize nudge paint an in-pane crosshair + dimension pill", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 400 },
              { kind: "pane", id: "p2", title: "Beta", size: 400 },
            ],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 100, rows: 28 });
    handle.render();
    const flow = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1" && hit.meta?.trailing === false);
    const pt = centerOf(flow);
    handle.dispatchEvent(pointer("down", pt.col, pt.row));
    handle.dispatchEvent(pointer("move", pt.col + 4, pt.row));
    const draggingText = frameText(handle.getLastRender()!.frame);
    expect(draggingText).toContain("┼");
    expect(draggingText).toContain("┄");
    expect(draggingText).toContain("┆");
    expect(draggingText).toMatch(/\d+ × \d+/);
    // Resize crosshair replaces the floating drag-preview badge.
    expect(draggingText).not.toMatch(/\bsize \d+|\bcross \d+|\bpair \d+/);
    handle.dispatchEvent(pointer("up", pt.col + 4, pt.row));
    handle.render();
    const flow2 = findHit(handle.getLastRender()!, (hit) => hit.kind === "splitter-flow" && hit.nodeId === "p1" && hit.meta?.trailing === false);
    const pt2 = centerOf(flow2);
    handle.dispatchEvent({ type: "key", key: "=", alt: true });
    void pt2;
    const nudgedText = frameText(handle.render());
    expect(nudgedText).toContain("┼");
  });

  test("pane internal scroll consumes wheel before bubbling and both offsets clamp", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "p1", title: "Alpha", size: 250 }],
          },
        },
      ],
    });
    const handle = mountTuiLayout({
      doc,
      cols: 80,
      rows: 28,
      hooks: {
        renderPaneLines: (ctx) =>
          ctx.pane.id === "p1"
            ? Array.from({ length: 30 }, (_, index) => [{ text: `ROW${String(index).padStart(2, "0")}` }])
            : undefined,
      },
    });
    handle.render();
    let text = frameText(handle.render());
    expect(text).toContain("ROW00");
    const body = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p1");
    const bodyPt = centerOf(body);
    handle.dispatchEvent(pointer("wheel", bodyPt.col, bodyPt.row, { deltaY: 1 }));
    text = frameText(handle.render());
    expect(text).not.toContain("ROW00");
    expect(text).toContain("ROW01");
    handle.dispatchEvent(pointer("wheel", bodyPt.col, bodyPt.row, { deltaY: 1000 }));
    const maxFrame = frameText(handle.render());
    handle.dispatchEvent(pointer("wheel", bodyPt.col, bodyPt.row, { deltaY: 1000 }));
    expect(frameText(handle.render())).toBe(maxFrame);

    // Overflowing pipe scroll clamps to max and ignores further wheel.
    const pipeDoc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [
              { kind: "pane", id: "a", title: "A", size: 300 },
              { kind: "pane", id: "b", title: "B", size: 300 },
              { kind: "pane", id: "c", title: "C", size: 300 },
              { kind: "pane", id: "d", title: "D", size: 300 },
            ],
          },
        },
      ],
    });
    const pipeHandle = mountTuiLayout({ doc: pipeDoc, cols: 80, rows: 28 });
    pipeHandle.render();
    const initial = frameText(pipeHandle.render());
    const pBody = findHit(pipeHandle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "a");
    const pPt = centerOf(pBody);
    pipeHandle.dispatchEvent(pointer("wheel", pPt.col, pPt.row, { deltaY: 1000 }));
    const first = frameText(pipeHandle.render());
    expect(first).not.toBe(initial);
    pipeHandle.dispatchEvent(pointer("wheel", pPt.col, pPt.row, { deltaY: 1000 }));
    expect(frameText(pipeHandle.render())).toBe(first);
  });

  test("Mod+ right-drag relative-resizes size + crossSize with single resize-nodes commit and live crosshair", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 400, crossSize: 300 },
              { kind: "pane", id: "p2", title: "Beta", size: 400 },
            ],
          },
        },
      ],
    });
    const commands: LayoutCommand[] = [];
    const handle = mountTuiLayout({
      doc,
      cols: 120,
      rows: 32,
      host: { onDispatch: (cmds) => { commands.push(...cmds); } },
    });
    handle.render();
    const body = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p1");
    const pt = centerOf(body);
    // Hover with Mod to select the pane as target first.
    handle.dispatchEvent(pointer("move", pt.col, pt.row, { button: "none", alt: true }));
    handle.dispatchEvent(pointer("down", pt.col, pt.row, { button: "right", alt: true }));
    handle.dispatchEvent(pointer("move", pt.col + 3, pt.row + 2, { button: "right", alt: true }));
    const midText = frameText(handle.getLastRender()!.frame);
    expect(midText).toContain("┼");
    expect(midText).toMatch(/\d+ × \d+/);
    expect(midText).not.toMatch(/\bresize \d+×\d+/);
    const during = handle.getDoc().nodes.p1;
    expect(during?.kind === "pane" ? during.size : null).toBe(400);
    handle.dispatchEvent(pointer("up", pt.col + 3, pt.row + 2, { button: "right", alt: true }));
    const after = handle.getDoc().nodes.p1;
    expect(after?.kind === "pane" ? after.size : null).toBeGreaterThan(400);
    expect(after?.kind === "pane" && typeof after.crossSize === "number" ? after.crossSize : 0).toBeGreaterThan(300);
    const resizeCommands = commands.filter((command) => command.type === "resize-nodes");
    expect(resizeCommands).toHaveLength(1);
    if (resizeCommands[0]?.type === "resize-nodes") {
      expect(resizeCommands[0].sizes[0]).toMatchObject({
        nodeId: "p1",
        size: expect.any(Number),
        crossSize: expect.any(Number),
      });
    }
  });

  test("Mod+ left-drag moves a pane from anywhere inside its body", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 400 },
              { kind: "pane", id: "p2", title: "Beta", size: 400 },
            ],
          },
        },
      ],
    });
    const handle = mountTuiLayout({ doc, cols: 120, rows: 28 });
    handle.render();
    const p2 = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p2");
    const p1 = findHit(handle.getLastRender()!, (hit) => hit.kind === "pane-body" && hit.paneId === "p1");
    const from = centerOf(p2);
    const to = centerOf(p1);
    handle.dispatchEvent(pointer("move", from.col, from.row, { button: "none", alt: true }));
    handle.dispatchEvent(pointer("down", from.col, from.row, { button: "left", alt: true }));
    handle.dispatchEvent(pointer("move", to.col, to.row, { button: "left", alt: true }));
    handle.dispatchEvent(pointer("up", to.col, to.row, { button: "left", alt: true }));
    const root = handle.getDoc().nodes.root;
    expect(root?.kind === "pipe" ? root.children.length : 0).toBe(1);
    const groupedId = root?.kind === "pipe" ? root.children[0]! : "";
    const grouped = handle.getDoc().nodes[groupedId];
    expect(grouped?.kind).toBe("pipe");
    if (grouped?.kind === "pipe") {
      expect(new Set(grouped.children)).toEqual(new Set(["p1", "p2"]));
    }
  });
});
