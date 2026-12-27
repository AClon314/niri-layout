import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LAYER_FOLLOW,
  applyCommand,
  applyCommands,
  clone,
  computeGeometry,
  createHistory,
  createLayout,
  createLayoutView,
  createPipe,
  describeCommand,
  deserialize,
  isLayerFollow,
  planCanvasPan,
  planElementsMove,
  planMove,
  repair,
  resolveLayerFollow,
  selectMovableLayers,
  serialize,
  validate,
  validateCommand,
  type Layer,
  type LayoutCommand,
  type LayoutDoc,
} from "../src/index.ts";

function makeMultiLayerDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        world: { x: 100, y: 50 },
        root: {
          kind: "pipe",
          id: "r-main",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p1", title: "One" },
            { kind: "pane", id: "p2", title: "Two" },
          ],
        },
      },
      {
        id: "float",
        world: { x: 400, y: 200 },
        window: { width: 320, height: 240 },
        root: {
          kind: "pipe",
          id: "r-float",
          flowAxis: "x",
          children: [{ kind: "pane", id: "pf", title: "Float" }],
        },
      },
      {
        id: "hud",
        follow: false,
        world: { x: 20, y: 30 },
        window: { width: 200, height: 120 },
        root: {
          kind: "pipe",
          id: "r-hud",
          flowAxis: "x",
          children: [{ kind: "pane", id: "ph", title: "HUD" }],
        },
      },
    ],
  });
}

describe("Layer.follow schema, commands, geometry and view", () => {
  test("DEFAULT_LAYER_FOLLOW, isLayerFollow, and resolveLayerFollow", () => {
    expect(DEFAULT_LAYER_FOLLOW).toBe(true);
    expect(isLayerFollow(true)).toBe(true);
    expect(isLayerFollow(false)).toBe(true);
    expect(isLayerFollow(undefined)).toBe(false);
    expect(isLayerFollow(null)).toBe(false);
    expect(isLayerFollow("x")).toBe(false);
    expect(isLayerFollow(0)).toBe(false);

    expect(resolveLayerFollow(undefined)).toBe(true);
    expect(resolveLayerFollow(null)).toBe(true);
    expect(resolveLayerFollow({})).toBe(true);
    expect(resolveLayerFollow({ follow: true })).toBe(true);
    expect(resolveLayerFollow({ follow: false })).toBe(false);
    // Truthy forward-compatibility for future string follow modes.
    expect(resolveLayerFollow({ follow: "x" as unknown as boolean })).toBe(true);
  });

  test("createLayout normalizes follow (omits true, stores false, drops invalid)", () => {
    const doc = createLayout({
      layers: [
        {
          id: "default",
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] },
        },
        {
          id: "explicit-true",
          follow: true,
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
        {
          id: "pinned",
          follow: false,
          root: { kind: "pipe", id: "r3", flowAxis: "x", children: [] },
        },
        {
          id: "invalid",
          follow: "nope" as unknown as boolean,
          root: { kind: "pipe", id: "r4", flowAxis: "x", children: [] },
        },
      ],
    });
    expect("follow" in doc.layers[0]!).toBe(false);
    expect("follow" in doc.layers[1]!).toBe(false);
    expect(doc.layers[2]!.follow).toBe(false);
    expect("follow" in doc.layers[3]!).toBe(false);
    expect(validate(doc).ok).toBe(true);
  });

  test("validate rejects non-boolean follow; repair/serialize/clone canonicalize it", () => {
    const doc = makeMultiLayerDoc();
    expect(validate(doc).ok).toBe(true);

    const bad = clone(doc);
    (bad.layers[0] as unknown as Record<string, unknown>).follow = "pinned";
    const validation = validate(bad);
    expect(validation.ok).toBe(false);
    expect(validation.errors.some((e) => e.includes("layers[0].follow") && e.includes("expected boolean"))).toBe(
      true,
    );

    const repaired = repair(bad);
    expect(validate(repaired).ok).toBe(true);
    expect("follow" in repaired.layers[0]!).toBe(false);
    expect(repaired.layers[2]!.follow).toBe(false);

    const withTrue = clone(doc);
    withTrue.layers[0]!.follow = true;
    expect(validate(withTrue).ok).toBe(true);
    const repairedTrue = repair(withTrue);
    expect("follow" in repairedTrue.layers[0]!).toBe(false);

    const serialized = serialize(withTrue);
    const parsed = JSON.parse(serialized) as LayoutDoc;
    expect("follow" in parsed.layers[0]!).toBe(false);
    expect(parsed.layers[2]!.follow).toBe(false);

    const roundTrip = deserialize(serialized);
    expect(roundTrip.errors).toEqual([]);
    expect(roundTrip.doc.layers[2]!.follow).toBe(false);
    expect("follow" in roundTrip.doc.layers[0]!).toBe(false);

    const cloned = clone(withTrue);
    expect("follow" in cloned.layers[0]!).toBe(false);
    expect(cloned.layers[2]!.follow).toBe(false);
  });

  test("set-layer-follow validates, updates, no-ops, describes, and supports undo/redo", () => {
    const doc = makeMultiLayerDoc();

    expect(
      validateCommand(doc, { type: "set-layer-follow", layerId: "missing", follow: false }),
    ).toContain("unknown layer");
    expect(
      validateCommand(doc, {
        type: "set-layer-follow",
        layerId: "main",
        follow: "no" as unknown as boolean,
      }),
    ).toContain("boolean");
    expect(
      applyCommand(doc, {
        type: "set-layer-follow",
        layerId: "main",
        follow: "no" as unknown as boolean,
      }),
    ).toBe(doc);

    // No-op when already following (true) or already pinned (false).
    expect(applyCommand(doc, { type: "set-layer-follow", layerId: "main", follow: true })).toBe(
      doc,
    );
    expect(applyCommand(doc, { type: "set-layer-follow", layerId: "hud", follow: false })).toBe(
      doc,
    );

    // Pin main -> stores follow: false.
    const pinned = applyCommand(doc, { type: "set-layer-follow", layerId: "main", follow: false });
    expect(pinned).not.toBe(doc);
    expect(pinned.layers.find((l) => l.id === "main")?.follow).toBe(false);

    // Unpin main -> deletes follow field.
    const unpinned = applyCommand(pinned, {
      type: "set-layer-follow",
      layerId: "main",
      follow: true,
    });
    expect(unpinned).not.toBe(pinned);
    expect("follow" in unpinned.layers.find((l) => l.id === "main")!).toBe(false);

    // describeCommand.
    expect(describeCommand({ type: "set-layer-follow", layerId: "hud", follow: true })).toBe(
      "set-layer-follow hud true",
    );
    expect(describeCommand({ type: "set-layer-follow", layerId: "main", follow: false })).toBe(
      "set-layer-follow main false",
    );

    // Undo / redo via history.
    const history = createHistory(doc);
    expect(history.apply({ type: "set-layer-follow", layerId: "main", follow: false })).toBe(true);
    expect(history.doc.layers.find((l) => l.id === "main")?.follow).toBe(false);
    expect(history.undo()).toBe(true);
    expect("follow" in history.doc.layers.find((l) => l.id === "main")!).toBe(false);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers.find((l) => l.id === "main")?.follow).toBe(false);
  });

  test("insert-layer validates and normalizes follow", () => {
    const doc = makeMultiLayerDoc();
    const badRoot = createPipe({ id: "r-bad", flowAxis: "x", label: "bad" });
    expect(
      validateCommand(doc, {
        type: "insert-layer",
        layer: {
          id: "bad-follow",
          rootId: badRoot.id,
          activePaneId: null,
          follow: 1 as unknown as boolean,
        },
        nodes: { [badRoot.id]: badRoot },
      }),
    ).toContain("follow");

    const trueRoot = createPipe({ id: "r-true", flowAxis: "x", label: "true" });
    const withTrue = applyCommand(doc, {
      type: "insert-layer",
      layer: { id: "new-true", rootId: trueRoot.id, activePaneId: null, follow: true },
      nodes: { [trueRoot.id]: trueRoot },
    });
    expect("follow" in withTrue.layers.find((l) => l.id === "new-true")!).toBe(false);

    const falseRoot = createPipe({ id: "r-false", flowAxis: "x", label: "false" });
    const withFalse = applyCommand(withTrue, {
      type: "insert-layer",
      layer: { id: "new-false", rootId: falseRoot.id, activePaneId: null, follow: false },
      nodes: { [falseRoot.id]: falseRoot },
    });
    expect(withFalse.layers.find((l) => l.id === "new-false")?.follow).toBe(false);
  });

  test("computeGeometry canvasBounds excludes follow:false layers while keeping follow:true and maximized windows", () => {
    const doc = createLayout({
      layers: [
        {
          id: "canvas",
          world: { x: 0, y: 0 },
          root: { kind: "pipe", id: "rc", flowAxis: "x", children: [] },
        },
        {
          id: "hud-far",
          follow: false,
          world: { x: 9000, y: 8000 },
          window: { width: 300, height: 200 },
          root: { kind: "pipe", id: "rh", flowAxis: "x", children: [] },
        },
      ],
    });
    const geom = computeGeometry(doc, { viewportWidth: 1000, viewportHeight: 600 });
    expect(geom.canvasBounds).toEqual({ left: 0, top: 0, right: 1000, bottom: 600 });

    // Maximized window with default follow:true still contributes.
    const withMax = createLayout({
      layers: [
        {
          id: "win",
          world: { x: 500, y: 500 },
          window: { width: 300, height: 200, state: "maximized" },
          root: { kind: "pipe", id: "rw", flowAxis: "x", children: [] },
        },
        {
          id: "hud",
          follow: false,
          world: { x: -5000, y: -5000 },
          window: { width: 200, height: 100 },
          root: { kind: "pipe", id: "rh2", flowAxis: "x", children: [] },
        },
      ],
    });
    const geomMax = computeGeometry(withMax, { viewportWidth: 800, viewportHeight: 500 });
    expect(geomMax.canvasBounds).toEqual({ left: 0, top: 0, right: 800, bottom: 500 });

    // Only pinned layers -> canvasBounds is null.
    const onlyPinned = createLayout({
      layers: [
        {
          id: "only-hud",
          follow: false,
          world: { x: 100, y: 100 },
          window: { width: 300, height: 200 },
          root: { kind: "pipe", id: "ro", flowAxis: "x", children: [] },
        },
      ],
    });
    expect(computeGeometry(onlyPinned, { viewportWidth: 800, viewportHeight: 600 }).canvasBounds).toBeNull();
  });

  test("ViewLayer exposes resolved follow boolean", () => {
    const doc = makeMultiLayerDoc();
    const view = createLayoutView(doc);
    expect(view.layerById.get("main")?.follow).toBe(true);
    expect(view.layerById.get("float")?.follow).toBe(true);
    expect(view.layerById.get("hud")?.follow).toBe(false);
  });
});

describe("generalized move system (packages/core/src/move.ts)", () => {
  test("selectMovableLayers respects live, follow, hidden, detached and explicit layerIds", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] },
        },
        {
          id: "through",
          pointerEvents: "none",
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
        {
          id: "hud",
          follow: false,
          root: { kind: "pipe", id: "r3", flowAxis: "x", children: [] },
        },
        {
          id: "hidden",
          visible: false,
          root: { kind: "pipe", id: "r4", flowAxis: "x", children: [] },
        },
        {
          id: "minimized",
          window: { width: 300, height: 200, state: "minimized" },
          root: { kind: "pipe", id: "r5", flowAxis: "x", children: [] },
        },
        {
          id: "detached",
          detached: true,
          root: { kind: "pipe", id: "r6", flowAxis: "x", children: [] },
        },
      ],
    });

    // Default: live layers with follow === true.
    expect(selectMovableLayers(doc).map((l: Layer) => l.id)).toEqual(["main", "through"]);

    // includePinned adds follow: false live layers.
    expect(selectMovableLayers(doc, { includePinned: true }).map((l) => l.id)).toEqual([
      "main",
      "through",
      "hud",
    ]);

    // includeHidden adds hidden + minimized (still excluding pinned/detached by default).
    expect(selectMovableLayers(doc, { includeHidden: true }).map((l) => l.id)).toEqual([
      "main",
      "through",
      "hidden",
      "minimized",
    ]);

    // includeDetached adds detached.
    expect(selectMovableLayers(doc, { includeDetached: true }).map((l) => l.id)).toEqual([
      "main",
      "through",
      "detached",
    ]);

    // Explicit layerIds allows even follow: false pinned layers, ignores unknown ids.
    expect(
      selectMovableLayers(doc, { layerIds: ["hud", "main", "unknown"] }).map((l) => l.id),
    ).toEqual(["main", "hud"]);

    // Explicit includePinned: false still filters out pinned even with layerIds.
    expect(
      selectMovableLayers(doc, { layerIds: ["hud", "main"], includePinned: false }).map(
        (l) => l.id,
      ),
    ).toEqual(["main"]);
  });

  test("planCanvasPan delegates to panCanvasCamera and emits no document commands", () => {
    const bounds = { left: 0, top: 0, right: 1200, bottom: 800 };
    const viewport = { width: 1000, height: 600 };

    const plan = planCanvasPan({ x: 50, y: 25 }, bounds, viewport, { dx: 120, dy: -40 });
    expect(plan).toEqual({
      action: "pan-canvas",
      camera: { x: 170, y: -15 },
      commands: [],
      layerPreviews: {},
      nodeTargets: [],
    });

    // Clamps to bounds expanded by 100% viewport.
    const clamped = planCanvasPan({ x: 0, y: 0 }, bounds, viewport, { dx: 5000, dy: -5000 });
    expect(clamped.camera).toEqual({ x: 1200, y: -600 });

    // Non-finite delta treated as 0.
    const safe = planCanvasPan({ x: 40, y: 60 }, bounds, viewport, {
      dx: Number.NaN,
      dy: Number.POSITIVE_INFINITY,
    });
    expect(safe.camera).toEqual({ x: 40, y: 60 });
  });

  test("planElementsMove translates multiple layers, rounds by default, and skips no-op commands", () => {
    const doc = makeMultiLayerDoc();
    const plan = planElementsMove(
      doc,
      [
        { kind: "layer", layerId: "main" },
        { kind: "layer", layerId: "float" },
        { kind: "layer", layerId: "main" }, // duplicate ignored
      ],
      { dx: 10.6, dy: -5.4 },
    );

    expect(plan.action).toBe("move-elements");
    expect(plan.camera).toBeNull();
    expect(plan.nodeTargets).toEqual([]);
    expect(plan.layerPreviews).toEqual({
      main: { x: 111, y: 45 },
      float: { x: 411, y: 195 },
    });
    expect(plan.commands).toEqual([
      { type: "set-layer-world", layerId: "main", world: { x: 111, y: 45 } },
      { type: "set-layer-world", layerId: "float", world: { x: 411, y: 195 } },
    ]);

    // Applying the planned commands updates both layers cleanly.
    const applied = applyCommands(doc, plan.commands);
    expect(applied.rejected).toEqual([]);
    expect(applied.doc.layers.find((l) => l.id === "main")?.world).toEqual({ x: 111, y: 45 });
    expect(applied.doc.layers.find((l) => l.id === "float")?.world).toEqual({ x: 411, y: 195 });

    // round: false preserves fractional coordinates.
    const unrounded = planElementsMove(
      doc,
      [{ kind: "layer", layerId: "main" }],
      { dx: 1.25, dy: -0.5 },
      { round: false },
    );
    expect(unrounded.layerPreviews).toEqual({ main: { x: 101.25, y: 49.5 } });
    expect(unrounded.commands).toEqual([
      { type: "set-layer-world", layerId: "main", world: { x: 101.25, y: 49.5 } },
    ]);

    // Delta that rounds to 0 produces preview but no command.
    const zero = planElementsMove(doc, [{ kind: "layer", layerId: "main" }], {
      dx: 0.2,
      dy: -0.2,
    });
    expect(zero.layerPreviews).toEqual({ main: { x: 100, y: 50 } });
    expect(zero.commands).toEqual([]);

    // Moving back to (0, 0) emits set-layer-world and clears stored world field.
    const backToOrigin = planElementsMove(doc, [{ kind: "layer", layerId: "main" }], {
      dx: -100,
      dy: -50,
    });
    expect(backToOrigin.commands).toEqual([
      { type: "set-layer-world", layerId: "main", world: { x: 0, y: 0 } },
    ]);
    const resetDoc = applyCommands(doc, backToOrigin.commands).doc;
    expect("world" in resetDoc.layers.find((l) => l.id === "main")!).toBe(false);
  });

  test("planElementsMove allows explicitly targeted follow:false pinned layers and skips maximized/detached/missing", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          world: { x: 0, y: 0 },
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] },
        },
        {
          id: "hud",
          follow: false,
          world: { x: 20, y: 30 },
          window: { width: 200, height: 100 },
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
        {
          id: "max",
          world: { x: 50, y: 50 },
          window: { width: 400, height: 300, state: "maximized" },
          root: { kind: "pipe", id: "r3", flowAxis: "x", children: [] },
        },
        {
          id: "detached",
          detached: true,
          world: { x: 10, y: 10 },
          root: { kind: "pipe", id: "r4", flowAxis: "x", children: [] },
        },
        {
          id: "hidden",
          visible: false,
          world: { x: 5, y: 5 },
          root: { kind: "pipe", id: "r5", flowAxis: "x", children: [] },
        },
      ],
    });

    const plan = planElementsMove(
      doc,
      [
        { kind: "layer", layerId: "hud" },
        { kind: "layer", layerId: "max" },
        { kind: "layer", layerId: "detached" },
        { kind: "layer", layerId: "hidden" },
        { kind: "layer", layerId: "missing" },
        { kind: "camera" },
      ],
      { dx: 15, dy: 25 },
    );

    expect(Object.keys(plan.layerPreviews).sort()).toEqual(["hidden", "hud"]);
    expect(plan.layerPreviews.hud).toEqual({ x: 35, y: 55 });
    expect(plan.layerPreviews.hidden).toEqual({ x: 20, y: 30 });
    expect(plan.commands).toEqual([
      { type: "set-layer-world", layerId: "hud", world: { x: 35, y: 55 } },
      { type: "set-layer-world", layerId: "hidden", world: { x: 20, y: 30 } },
    ]);

    // includeHidden: false skips hidden/minimized layers.
    const visibleOnly = planElementsMove(
      doc,
      [
        { kind: "layer", layerId: "hud" },
        { kind: "layer", layerId: "hidden" },
      ],
      { dx: 15, dy: 25 },
      { includeHidden: false },
    );
    expect(Object.keys(visibleOnly.layerPreviews)).toEqual(["hud"]);
  });

  test("planElementsMove deduplicates node targets, skips nodes in moving layers, and runs nodeAdapter", () => {
    const doc = makeMultiLayerDoc();
    const adapterCalls: Array<{ nodeId: string; layerId: string | null; dx: number; dy: number }> =
      [];

    const plan = planElementsMove(
      doc,
      [
        // Node p1 belongs to "main", which is targeted AFTER p1 — must still be skipped!
        { kind: "node", nodeId: "p1" },
        { kind: "node", nodeId: "pf" },
        { kind: "node", nodeId: "pf" }, // duplicate node
        { kind: "node", nodeId: "missing-node" },
        { kind: "layer", layerId: "main" },
      ],
      { dx: 30, dy: 40 },
      {
        nodeAdapter({ nodeId, layerId, delta }) {
          adapterCalls.push({ nodeId, layerId, dx: delta.dx, dy: delta.dy });
          const cmd: LayoutCommand = { type: "focus-pane", paneId: nodeId };
          return [cmd];
        },
      },
    );

    expect(plan.layerPreviews).toEqual({ main: { x: 130, y: 90 } });
    expect(plan.nodeTargets).toEqual(["pf"]);
    expect(adapterCalls).toEqual([{ nodeId: "pf", layerId: "float", dx: 30, dy: 40 }]);
    expect(plan.commands).toEqual([
      { type: "set-layer-world", layerId: "main", world: { x: 130, y: 90 } },
      { type: "focus-pane", paneId: "pf" },
    ]);

    // nodeAdapter returning null/undefined emits no extra commands.
    const noopAdapter = planElementsMove(
      doc,
      [{ kind: "node", nodeId: "pf" }],
      { dx: 10, dy: 0 },
      { nodeAdapter: () => null },
    );
    expect(noopAdapter.nodeTargets).toEqual(["pf"]);
    expect(noopAdapter.commands).toEqual([]);
  });

  test("planMove dispatches pan-canvas and move-elements requests", () => {
    const doc = makeMultiLayerDoc();
    const pan = planMove(doc, {
      action: "pan-canvas",
      camera: { x: 10, y: 20 },
      bounds: { left: 0, top: 0, right: 1000, bottom: 800 },
      viewport: { width: 800, height: 600 },
      delta: { dx: 50, dy: -10 },
    });
    expect(pan.action).toBe("pan-canvas");
    expect(pan.camera).toEqual({ x: 60, y: 10 });
    expect(pan.commands).toEqual([]);

    const move = planMove(doc, {
      action: "move-elements",
      targets: [{ kind: "layer", layerId: "float" }],
      delta: { dx: -50, dy: 25 },
    });
    expect(move.action).toBe("move-elements");
    expect(move.camera).toBeNull();
    expect(move.layerPreviews).toEqual({ float: { x: 350, y: 225 } });
    expect(move.commands).toEqual([
      { type: "set-layer-world", layerId: "float", world: { x: 350, y: 225 } },
    ]);
  });
});
