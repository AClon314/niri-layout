import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LAYER_OPACITY,
  DEFAULT_LAYER_POINTER_EVENTS,
  applyCommand,
  createHistory,
  createLayout,
  createLayoutView,
  describeCommand,
  ensureInteractiveLiveLayer,
  interactiveActiveLayerId,
  isLayerInteractive,
  isLayerLive,
  isLayerWindow,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  isLayerWorld,
  repair,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveLayerWorld,
  serialize,
  deserialize,
  validate,
  validateCommand,
  type Layer,
  type LayerWindow,
  type LayoutCommand,
  type LayoutDoc,
} from "../src/index.ts";
import {
  serializeBranch,
  type LayerWorld,
} from "../src/index.ts";

function threeLayerDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "l2",
    layers: [
      { id: "l0", root: { kind: "pipe", id: "r0", flowAxis: "x", children: [{ kind: "pane", id: "p0" }] }, activePaneId: "p0" },
      { id: "l1", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ kind: "pane", id: "p1" }] }, activePaneId: "p1" },
      { id: "l2", root: { kind: "pipe", id: "r2", flowAxis: "x", children: [{ kind: "pane", id: "p2" }] }, activePaneId: "p2" },
    ],
  });
}

describe("layer model fields and helpers", () => {
  test("resolve helpers default invalid/omitted values and return fresh worlds", () => {
    const empty: Layer = { id: "L", rootId: "r", activePaneId: null };
    expect(resolveLayerOpacity(empty)).toBe(DEFAULT_LAYER_OPACITY);
    expect(resolveLayerPointerEvents(empty)).toBe(DEFAULT_LAYER_POINTER_EVENTS);
    expect(resolveLayerWorld(empty)).toEqual({ x: 0, y: 0 });

    const first = resolveLayerWorld(empty);
    const second = resolveLayerWorld(empty);
    expect(first).not.toBe(second);
    first.x = 99;
    expect(second.x).toBe(0);

    const layer: Layer = {
      id: "L",
      rootId: "r",
      activePaneId: null,
      opacity: 0.25,
      pointerEvents: "none",
      world: { x: 12, y: -8 },
    };
    expect(resolveLayerOpacity(layer)).toBe(0.25);
    expect(resolveLayerPointerEvents(layer)).toBe("none");
    const world = resolveLayerWorld(layer);
    expect(world).toEqual({ x: 12, y: -8 });
    expect(world).not.toBe(layer.world);
    world.x = 100;
    expect(layer.world!.x).toBe(12);

    // Runtime-malformed values collapse to defaults instead of NaN.
    const bad = {
      id: "B",
      rootId: "r",
      activePaneId: null,
      opacity: Number.NaN,
      pointerEvents: "bogus",
      world: { x: Number.POSITIVE_INFINITY, y: "nope" },
    } as unknown as Layer;
    expect(resolveLayerOpacity(bad)).toBe(1);
    expect(resolveLayerPointerEvents(bad)).toBe("auto");
    expect(resolveLayerWorld(bad)).toEqual({ x: 0, y: 0 });
    expect(resolveLayerOpacity({ opacity: 2 } as Layer)).toBe(1);
    expect(resolveLayerOpacity({ opacity: -0.5 } as Layer)).toBe(1);
  });

  test("isLayerLive excludes hidden/detached/minimized windows; isLayerInteractive also excludes pointerEvents:none", () => {
    const base: Layer = { id: "L", rootId: "r", activePaneId: null };
    expect(isLayerLive(base)).toBe(true);
    expect(isLayerInteractive(base)).toBe(true);
    expect(isLayerLive({ ...base, pointerEvents: "none" })).toBe(true);
    expect(isLayerInteractive({ ...base, pointerEvents: "none" })).toBe(false);
    expect(isLayerLive({ ...base, visible: false })).toBe(false);
    expect(isLayerInteractive({ ...base, visible: false })).toBe(false);
    expect(isLayerLive({ ...base, detached: true })).toBe(false);
    expect(isLayerInteractive({ ...base, detached: true })).toBe(false);
    const window = { width: 400, height: 300 };
    expect(isLayerLive({ ...base, window })).toBe(true);
    expect(isLayerInteractive({ ...base, window })).toBe(true);
    expect(isLayerLive({ ...base, window: { ...window, state: "maximized" } })).toBe(true);
    expect(isLayerLive({ ...base, window: { ...window, state: "minimized" } })).toBe(false);
    expect(isLayerInteractive({ ...base, window: { ...window, state: "minimized" } })).toBe(false);
  });

  test("LayerWindow guards validate strict plain objects and resolve fresh copies", () => {
    expect(isLayerWindow({ width: 400, height: 300 })).toBe(true);
    expect(isLayerWindow({ width: 400, height: 300, state: "minimized" })).toBe(true);
    expect(isLayerWindow({ width: 400, height: 300, state: "maximized" })).toBe(true);
    expect(isLayerWindow(Object.assign(Object.create(null) as object, { width: 1, height: 2 }))).toBe(true);

    const invalid: unknown[] = [
      null,
      [],
      {},
      { width: 0, height: 10 },
      { width: 10, height: -1 },
      { width: Number.NaN, height: 10 },
      { width: 10, height: Number.POSITIVE_INFINITY },
      { width: "10", height: 10 },
      { width: 10 },
      { width: 10, height: 10, state: "normal" },
      { width: 10, height: 10, state: undefined },
      { width: 10, height: 10, extra: true },
      JSON.parse('{"width":10,"height":10,"__proto__":{"polluted":true}}'),
      Object.create({ width: 10, height: 10 }),
    ];
    for (const value of invalid) expect(isLayerWindow(value)).toBe(false);

    const base: Layer = { id: "L", rootId: "r", activePaneId: null };
    expect(resolveLayerWindow(base)).toBeNull();
    expect(resolveLayerWindow({ window: { width: -1, height: 10 } as LayerWindow })).toBeNull();

    const layer: Layer = {
      ...base,
      window: { width: 400, height: 300, state: "maximized" },
    };
    const resolved = resolveLayerWindow(layer)!;
    expect(resolved).toEqual({ width: 400, height: 300, state: "maximized" });
    expect(resolved).not.toBe(layer.window);
    resolved.width = 999;
    expect(layer.window!.width).toBe(400);
    expect(isLayerWindowMaximized(layer)).toBe(true);
    expect(isLayerWindowMinimized(layer)).toBe(false);
    const minimized: Layer = { ...base, window: { width: 200, height: 100, state: "minimized" } };
    expect(isLayerWindowMinimized(minimized)).toBe(true);
    expect(isLayerWindowMaximized(minimized)).toBe(false);
    expect(isLayerWindowMinimized(base)).toBe(false);
  });

  test("createLayout accepts new fields, canonicalizes defaults, and ensures interactive active", () => {
    const doc = createLayout({
      layers: [
        {
          id: "main",
          name: "  Main  ",
          opacity: 0.5,
          pointerEvents: "auto",
          world: { x: 10, y: -20 },
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
        },
        {
          id: "defaults",
          name: "   ",
          opacity: 1,
          pointerEvents: "auto",
          world: { x: 0, y: 0 },
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
      ],
      activeLayerId: "main",
    });
    expect(doc.layers[0]).toMatchObject({
      id: "main",
      name: "Main",
      opacity: 0.5,
      world: { x: 10, y: -20 },
    });
    expect("pointerEvents" in doc.layers[0]!).toBe(false);
    expect("name" in doc.layers[1]!).toBe(false);
    expect("opacity" in doc.layers[1]!).toBe(false);
    expect("pointerEvents" in doc.layers[1]!).toBe(false);
    expect("world" in doc.layers[1]!).toBe(false);
    expect(doc.activeLayerId).toBe("main");
    expect(validate(doc).ok).toBe(true);

    const allThrough = createLayout({
      layers: [
        { id: "a", pointerEvents: "none", root: { kind: "pipe", id: "ra", flowAxis: "x", children: [] } },
        { id: "b", pointerEvents: "none", root: { kind: "pipe", id: "rb", flowAxis: "x", children: [] } },
      ],
      activeLayerId: "a",
    });
    // No interactive live layer: topmost visible non-detached loses pointerEvents.
    expect(allThrough.layers[0]!.pointerEvents).toBe("none");
    expect(allThrough.layers[1]!.pointerEvents).toBeUndefined();
    expect(allThrough.activeLayerId).toBe("b");
    expect(validate(allThrough).ok).toBe(true);

    const requestedThrough = createLayout({
      layers: [
        { id: "bottom", root: { kind: "pipe", id: "rb", flowAxis: "x", children: [] } },
        { id: "through", pointerEvents: "none", root: { kind: "pipe", id: "rt", flowAxis: "x", children: [] } },
      ],
      activeLayerId: "through",
    });
    expect(requestedThrough.activeLayerId).toBe("bottom");
  });

  test("createLayout sanitizes window layers and falls back active from minimized windows", () => {
    const inputWindow = { width: 640, height: 480 };
    const doc = createLayout({
      layers: [
        {
          id: "main",
          window: inputWindow,
          world: { x: 10, y: 20 },
          root: { kind: "pipe", id: "rm", flowAxis: "x", children: [{ kind: "pane", id: "pm" }] },
        },
        {
          id: "pop",
          window: { width: 320, height: 240, state: "minimized" },
          root: { kind: "pipe", id: "rp", flowAxis: "x", children: [{ kind: "pane", id: "pp" }] },
        },
        {
          id: "bad",
          window: { width: -1, height: 0, extra: true } as unknown as LayerWindow,
          root: { kind: "pipe", id: "rb", flowAxis: "x", children: [] },
        },
        {
          id: "max",
          window: { width: 200, height: 100, state: "maximized" },
          root: { kind: "pipe", id: "rx", flowAxis: "x", children: [] },
        },
      ],
      activeLayerId: "pop",
    });
    expect(doc.layers[0]!.window).toEqual({ width: 640, height: 480 });
    expect(doc.layers[0]!.window).not.toBe(inputWindow);
    expect(doc.layers[1]!.window).toEqual({ width: 320, height: 240, state: "minimized" });
    expect("window" in doc.layers[2]!).toBe(false);
    expect(doc.layers[3]!.window).toEqual({ width: 200, height: 100, state: "maximized" });
    // Minimized pop is skipped; maximized "max" is the topmost interactive live.
    expect(doc.activeLayerId).toBe("max");
    expect(validate(doc).ok).toBe(true);

    const allMinimized = createLayout({
      layers: [
        {
          id: "a",
          window: { width: 300, height: 200, state: "minimized" },
          root: { kind: "pipe", id: "ra", flowAxis: "x", children: [] },
        },
        {
          id: "b",
          window: { width: 500, height: 400, state: "minimized" },
          root: { kind: "pipe", id: "rb", flowAxis: "x", children: [] },
        },
      ],
      activeLayerId: "a",
    });
    expect(allMinimized.layers[1]!.window).toEqual({ width: 500, height: 400 });
    expect(allMinimized.activeLayerId).toBe("b");
    expect(validate(allMinimized).ok).toBe(true);
  });
});

describe("layer schema validation / repair / serialization", () => {
  test("validate accepts new fields and reports invalid values", () => {
    const raw = JSON.parse(
      serialize(
        createLayout({
          layers: [
            {
              id: "L",
              name: "Layer One",
              opacity: 0.4,
              pointerEvents: "none",
              world: { x: -4, y: 9 },
              root: { kind: "pipe", id: "r", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
            },
          ],
        }),
      ),
    ) as Record<string, any>;
    expect(validate(raw).ok).toBe(true);

    raw.layers[0].name = "   ";
    raw.layers[0].opacity = 1.5;
    raw.layers[0].pointerEvents = "visible";
    raw.layers[0].world = { x: 1, y: 2, z: 3 };
    const errors = validate(raw).errors;
    expect(errors).toContain("layers[0].name: expected a non-empty trimmed string");
    expect(errors).toContain("layers[0].opacity: expected a finite number between 0 and 1");
    expect(errors).toContain('layers[0].pointerEvents: expected "auto" | "none"');
    expect(errors).toContain(
      "layers[0].world: expected a plain object { x, y } with finite numbers and no extra keys",
    );

    const missing = JSON.parse(JSON.stringify(raw)) as Record<string, any>;
    missing.layers[0].world = { x: 1 };
    expect(validate(missing).errors.some((error) => error.startsWith("layers[0].world:"))).toBe(true);

    const polluted = JSON.parse(JSON.stringify(raw)) as Record<string, any>;
    polluted.layers[0].world = JSON.parse(
      '{"x":1,"y":2,"__proto__":{"polluted":true}}',
    ) as Record<string, unknown>;
    expect(validate(polluted).errors.some((error) => error.startsWith("layers[0].world:"))).toBe(true);
    expect(isLayerWorld(polluted.layers[0].world)).toBe(false);

    const protoWorld = Object.create({ x: 1, y: 2 }) as unknown;
    expect(isLayerWorld(protoWorld)).toBe(false);
    expect(isLayerWorld(Object.assign(Object.create(null) as object, { x: 1, y: 2 }))).toBe(true);
    expect(isLayerWorld({ x: Number.NaN, y: 1 })).toBe(false);
    expect(isLayerWorld({ x: 1, y: Number.POSITIVE_INFINITY })).toBe(false);
  });

  test("validate enforces interactive active live layer invariant", () => {
    const hiddenActive = JSON.parse(
      serialize(threeLayerDoc()),
    ) as Record<string, any>;
    hiddenActive.layers[2].visible = false;
    hiddenActive.activeLayerId = "l2";
    const hiddenErrors = validate(hiddenActive).errors;
    expect(hiddenErrors).toContain("activeLayerId: l2 must refer to an interactive live layer");

    const lockedActive = JSON.parse(
      serialize(threeLayerDoc()),
    ) as Record<string, any>;
    lockedActive.layers[2].pointerEvents = "none";
    lockedActive.activeLayerId = "l2";
    expect(validate(lockedActive).errors).toContain(
      "activeLayerId: l2 must refer to an interactive live layer",
    );

    const allThrough = JSON.parse(
      serialize(threeLayerDoc()),
    ) as Record<string, any>;
    for (const layer of allThrough.layers) layer.pointerEvents = "none";
    allThrough.activeLayerId = "l0";
    const errors = validate(allThrough).errors;
    expect(errors).toContain("layers: expected at least one interactive live layer");
    expect(errors).toContain("activeLayerId: l0 must refer to an interactive live layer");
  });

  test("repair drops invalid fields and unknown/prototype keys, trims/canonicalizes defaults", () => {
    const raw = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    raw.layers[0].name = "  Named  ";
    raw.layers[0].opacity = 1;
    raw.layers[0].pointerEvents = "auto";
    raw.layers[0].world = { x: 0, y: 0 };
    raw.layers[0].style = { legacy: true };
    raw.layers[1].name = "   ";
    raw.layers[1].opacity = 4;
    raw.layers[1].pointerEvents = "nope";
    raw.layers[1].world = { x: 1, y: 2, extra: true };
    raw.layers[2].name = 7;
    raw.layers[2].world = { x: Number.POSITIVE_INFINITY, y: 2 };
    const repaired = repair(raw);
    expect(repaired.layers[0]!.name).toBe("Named");
    expect("opacity" in repaired.layers[0]!).toBe(false);
    expect("pointerEvents" in repaired.layers[0]!).toBe(false);
    expect("world" in repaired.layers[0]!).toBe(false);
    expect("style" in repaired.layers[0]!).toBe(false);
    for (const layer of repaired.layers.slice(1)) {
      expect("name" in layer).toBe(false);
      expect("opacity" in layer).toBe(false);
      expect("pointerEvents" in layer).toBe(false);
      expect("world" in layer).toBe(false);
    }
    expect(validate(repaired).ok).toBe(true);
  });

  test("repair restores topmost visible non-detached pointer-through layer and interactive active", () => {
    const raw = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    for (const layer of raw.layers) layer.pointerEvents = "none";
    raw.layers[1].visible = false;
    raw.activeLayerId = "l0";
    const repaired = repair(raw);
    // Topmost visible non-detached is l2: its pointerEvents is cleared.
    expect(repaired.layers[0]!.pointerEvents).toBe("none");
    expect(repaired.layers[1]!.pointerEvents).toBe("none");
    expect(repaired.layers[2]!.pointerEvents).toBeUndefined();
    expect(repaired.activeLayerId).toBe("l2");
    expect(validate(repaired).ok).toBe(true);

    // All hidden: topmost layer loses visibility/pointer lock and becomes interactive active.
    const hiddenRaw = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    for (const layer of hiddenRaw.layers) {
      layer.visible = false;
      layer.pointerEvents = "none";
    }
    const repairedHidden = repair(hiddenRaw);
    expect(repairedHidden.layers[2]!.visible).toBeUndefined();
    expect(repairedHidden.layers[2]!.pointerEvents).toBeUndefined();
    expect(repairedHidden.activeLayerId).toBe("l2");
    expect(validate(repairedHidden).ok).toBe(true);
  });

  test("serialize omits defaults, preserves stable key order and round-trips", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L1",
          name: "  Canvas  ",
          opacity: 0.75,
          pointerEvents: "none",
          world: { x: -120, y: 45 },
          root: { kind: "pipe", id: "r", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
        },
        {
          id: "L2",
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
      ],
      activeLayerId: "L2",
    });
    const text = serialize(doc);
    const parsed = JSON.parse(text) as { layers: Array<Record<string, unknown>> };
    expect(parsed.layers[0]).toEqual({
      id: "L1",
      rootId: "r",
      activePaneId: "a",
      name: "Canvas",
      opacity: 0.75,
      pointerEvents: "none",
      world: { x: -120, y: 45 },
    });
    expect(Object.keys(parsed.layers[0]!)).toEqual([
      "id",
      "rootId",
      "activePaneId",
      "name",
      "opacity",
      "pointerEvents",
      "world",
    ]);
    expect(parsed.layers[1]).toEqual({
      id: "L2",
      rootId: "r2",
      activePaneId: null,
    });
    const result = deserialize(text);
    expect(result.errors).toEqual([]);
    expect(serialize(result.doc)).toBe(text);

    // Default-valued fields are omitted even if present on an in-memory layer.
    const withDefaults: LayoutDoc = {
      ...doc,
      layers: doc.layers.map((layer) =>
        layer.id === "L2"
          ? {
              ...layer,
              name: "   ",
              opacity: 1,
              pointerEvents: "auto",
              world: { x: 0, y: 0 },
            }
          : layer,
      ),
    };
    expect(serialize(withDefaults)).toBe(
      serialize({
        ...withDefaults,
        layers: withDefaults.layers.map((layer) =>
          layer.id === "L2"
            ? { id: layer.id, rootId: layer.rootId, activePaneId: layer.activePaneId }
            : layer,
        ),
      }),
    );
  });

  test("validate/reject/repair/serialize handle Layer.window and minimized active invariant", () => {
    const raw = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    raw.layers[0].window = { width: 400, height: 300, state: "maximized" };
    expect(validate(raw).ok).toBe(true);

    const expectWindowError = (window: unknown) => {
      const bad = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
      bad.layers[0].window = window;
      const result = validate(bad);
      expect(result.ok).toBe(false);
      expect(result.errors).toContain(
        'layers[0].window: expected { width, height, state?: "minimized" | "maximized" }',
      );
    };
    expectWindowError({ width: 0, height: 100 });
    expectWindowError({ width: 100, height: -5 });
    expectWindowError({ width: Number.NaN, height: 100 });
    expectWindowError({ width: 100, height: 100, state: "normal" });
    expectWindowError({ width: 100, height: 100, extra: 1 });
    expectWindowError({ width: 100 });
    expectWindowError([]);
    expectWindowError(JSON.parse('{"width":100,"height":100,"__proto__":{"p":1}}'));

    const repairedRaw = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    repairedRaw.layers[0].window = { width: -5, height: 100, state: "maximized" };
    repairedRaw.layers[1].window = { width: 320, height: 240, state: "minimized" };
    const repaired = repair(repairedRaw);
    expect("window" in repaired.layers[0]!).toBe(false);
    expect(repaired.layers[1]!.window).toEqual({ width: 320, height: 240, state: "minimized" });
    expect(validate(repaired).ok).toBe(true);

    const minimizedActive = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    minimizedActive.layers[2].window = { width: 300, height: 200, state: "minimized" };
    minimizedActive.activeLayerId = "l2";
    const activeErrors = validate(minimizedActive).errors;
    expect(activeErrors).toContain("activeLayerId: l2 must refer to an interactive live layer");

    const allMinimized = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    for (const layer of allMinimized.layers) {
      layer.window = { width: 300, height: 200, state: "minimized" };
    }
    allMinimized.activeLayerId = "l0";
    const allErrors = validate(allMinimized).errors;
    expect(allErrors).toContain("layers: expected at least one interactive live layer");
    expect(allErrors).toContain("activeLayerId: l0 must refer to an interactive live layer");

    const withWindow = createLayout({
      layers: [
        {
          id: "win",
          name: "Win",
          opacity: 0.5,
          world: { x: 10, y: 20 },
          window: { width: 500, height: 400, state: "maximized" },
          root: { kind: "pipe", id: "rw", flowAxis: "x", children: [{ kind: "pane", id: "pw" }] },
        },
        { id: "live", root: { kind: "pipe", id: "rl", flowAxis: "x", children: [] } },
      ],
      activeLayerId: "live",
    });
    const parsed = JSON.parse(serialize(withWindow)) as { layers: Array<Record<string, unknown>> };
    expect(parsed.layers[0]!.window).toEqual({ width: 500, height: 400, state: "maximized" });
    expect(Object.keys(parsed.layers[0]!)).toEqual([
      "id",
      "rootId",
      "activePaneId",
      "name",
      "opacity",
      "world",
      "window",
    ]);
    const round = deserialize(serialize(withWindow));
    expect(round.errors).toEqual([]);
    expect(round.doc.layers[0]!.window).toEqual({ width: 500, height: 400, state: "maximized" });
    expect(round.doc.layers[0]!.window).not.toBe(withWindow.layers[0]!.window);
  });

  test("repair/ensureInteractiveLiveLayer normalizes all-minimized docs and preserves window sizes", () => {
    const raw = JSON.parse(serialize(threeLayerDoc())) as Record<string, any>;
    for (const layer of raw.layers) {
      layer.window = { width: 300, height: 200, state: "minimized" };
    }
    const repaired = repair(raw);
    expect(repaired.layers[2]!.window).toEqual({ width: 300, height: 200 });
    expect(repaired.layers[0]!.window).toEqual({ width: 300, height: 200, state: "minimized" });
    expect(repaired.activeLayerId).toBe("l2");
    expect(validate(repaired).ok).toBe(true);

    const layers: Layer[] = [
      { id: "a", rootId: "ra", activePaneId: null, window: { width: 100, height: 80, state: "minimized" } },
      {
        id: "b",
        rootId: "rb",
        activePaneId: null,
        visible: false,
        pointerEvents: "none",
        window: { width: 200, height: 120, state: "minimized" },
      },
    ];
    ensureInteractiveLiveLayer(layers);
    expect(layers[1]!.window).toEqual({ width: 200, height: 120 });
    expect(layers[1]!.visible).toBeUndefined();
    expect(layers[1]!.pointerEvents).toBeUndefined();
    expect(isLayerInteractive(layers[1]!)).toBe(true);
    expect(interactiveActiveLayerId(layers, "a")).toBe("b");
  });
});

describe("layer commands", () => {
  test("set-layer-name trims, clears, validates, is a no-op/same-ref and undoable", () => {
    const doc = threeLayerDoc();
    expect(
      validateCommand(doc, { type: "set-layer-name", layerId: "missing", name: "x" }),
    ).toContain("unknown layer");
    expect(
      validateCommand(doc, {
        type: "set-layer-name",
        layerId: "l0",
        name: 7 as unknown as string,
      }),
    ).toContain("name must be a string or null");

    const named = applyCommand(doc, {
      type: "set-layer-name",
      layerId: "l0",
      name: "  Main Layer  ",
    });
    expect(named.layers[0]!.name).toBe("Main Layer");
    expect(
      applyCommand(named, { type: "set-layer-name", layerId: "l0", name: "Main Layer" }),
    ).toBe(named);
    expect(
      applyCommand(named, { type: "set-layer-name", layerId: "l0", name: "  Main Layer " }),
    ).toBe(named);

    const cleared = applyCommand(named, { type: "set-layer-name", layerId: "l0", name: null });
    expect("name" in cleared.layers[0]!).toBe(false);
    expect(applyCommand(cleared, { type: "set-layer-name", layerId: "l0", name: null })).toBe(cleared);
    expect(applyCommand(cleared, { type: "set-layer-name", layerId: "l0", name: "   " })).toBe(cleared);

    expect(describeCommand({ type: "set-layer-name", layerId: "l0", name: "Main" })).toBe(
      "set-layer-name l0 Main",
    );
    expect(describeCommand({ type: "set-layer-name", layerId: "l0", name: null })).toBe(
      "set-layer-name l0 default",
    );

    const history = createHistory(doc);
    expect(history.apply({ type: "set-layer-name", layerId: "l0", name: "A" })).toBe(true);
    expect(history.doc.layers[0]!.name).toBe("A");
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[0]!.name).toBe("A");
  });

  test("set-layer-opacity validates 0..1/null, clears 1, and no-ops same value", () => {
    const doc = threeLayerDoc();
    for (const bad of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        validateCommand(doc, { type: "set-layer-opacity", layerId: "l0", opacity: bad }),
      ).toContain("opacity must be a finite number between 0 and 1");
      expect(applyCommand(doc, { type: "set-layer-opacity", layerId: "l0", opacity: bad })).toBe(doc);
    }
    expect(
      validateCommand(doc, { type: "set-layer-opacity", layerId: "missing", opacity: 0.5 }),
    ).toContain("unknown layer");

    const zero = applyCommand(doc, { type: "set-layer-opacity", layerId: "l0", opacity: 0 });
    expect(zero.layers[0]!.opacity).toBe(0);
    expect(applyCommand(zero, { type: "set-layer-opacity", layerId: "l0", opacity: 0 })).toBe(zero);
    const half = applyCommand(zero, { type: "set-layer-opacity", layerId: "l0", opacity: 0.5 });
    expect(half.layers[0]!.opacity).toBe(0.5);
    expect(applyCommand(half, { type: "set-layer-opacity", layerId: "l0", opacity: 0.5 })).toBe(half);

    const cleared = applyCommand(half, { type: "set-layer-opacity", layerId: "l0", opacity: 1 });
    expect("opacity" in cleared.layers[0]!).toBe(false);
    expect(applyCommand(cleared, { type: "set-layer-opacity", layerId: "l0", opacity: 1 })).toBe(cleared);
    expect(applyCommand(cleared, { type: "set-layer-opacity", layerId: "l0", opacity: null })).toBe(cleared);
    expect(
      describeCommand({ type: "set-layer-opacity", layerId: "l0", opacity: null }),
    ).toBe("set-layer-opacity l0 default");
    expect(
      describeCommand({ type: "set-layer-opacity", layerId: "l0", opacity: 0.25 }),
    ).toBe("set-layer-opacity l0 0.25");

    const history = createHistory(doc);
    expect(history.apply({ type: "set-layer-opacity", layerId: "l1", opacity: 0.25 })).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[1]!.opacity).toBe(0.25);
  });

  test("set-layer-pointer-events locks layers, falls back active, and protects the last interactive layer", () => {
    const doc = threeLayerDoc();
    expect(
      validateCommand(doc, {
        type: "set-layer-pointer-events",
        layerId: "l0",
        pointerEvents: "visible" as unknown as "none",
      }),
    ).toContain('pointerEvents must be "auto" | "none"');
    expect(
      validateCommand(doc, {
        type: "set-layer-pointer-events",
        layerId: "missing",
        pointerEvents: "none",
      }),
    ).toContain("unknown layer");

    // Locking the active top layer falls back to the topmost interactive layer.
    const lockTop = applyCommand(doc, {
      type: "set-layer-pointer-events",
      layerId: "l2",
      pointerEvents: "none",
    });
    expect(lockTop.layers[2]!.pointerEvents).toBe("none");
    expect(lockTop.activeLayerId).toBe("l1");
    expect(
      validateCommand(lockTop, { type: "focus-layer", layerId: "l2" }),
    ).toContain('not interactive (pointerEvents: "none")');
    expect(applyCommand(lockTop, { type: "focus-layer", layerId: "l2" })).toBe(lockTop);
    expect(
      validateCommand(lockTop, {
        type: "set-layer-pointer-events",
        layerId: "l2",
        pointerEvents: "none",
      }),
    ).toBeNull();
    expect(
      applyCommand(lockTop, {
        type: "set-layer-pointer-events",
        layerId: "l2",
        pointerEvents: "none",
      }),
    ).toBe(lockTop);

    // Focus-pane on a pointer-through layer only updates that layer's own focus.
    const focusThrough = applyCommand(lockTop, { type: "focus-pane", paneId: "p2" });
    expect(focusThrough.layers[2]!.activePaneId).toBe("p2");
    expect(focusThrough.activeLayerId).toBe("l1");

    const lockNext = applyCommand(lockTop, {
      type: "set-layer-pointer-events",
      layerId: "l1",
      pointerEvents: "none",
    });
    expect(lockNext.activeLayerId).toBe("l0");

    // The last interactive live layer cannot be locked, hidden, detached or removed.
    expect(
      validateCommand(lockNext, {
        type: "set-layer-pointer-events",
        layerId: "l0",
        pointerEvents: "none",
      }),
    ).toContain("no interactive live layer");
    expect(
      applyCommand(lockNext, {
        type: "set-layer-pointer-events",
        layerId: "l0",
        pointerEvents: "none",
      }),
    ).toBe(lockNext);
    expect(
      validateCommand(lockNext, { type: "set-layer-visible", layerId: "l0", visible: false }),
    ).toContain("no interactive live layer");
    expect(
      validateCommand(lockNext, { type: "set-layer-detached", layerId: "l0", detached: true }),
    ).toContain("no interactive live layer");
    expect(
      validateCommand(lockNext, { type: "remove-layer", layerId: "l0" }),
    ).toContain("no interactive live layer");

    // Unlocking does not steal focus; unlocking hidden/detached still cannot be active.
    const unlockThrough = applyCommand(lockNext, {
      type: "set-layer-pointer-events",
      layerId: "l1",
      pointerEvents: "auto",
    });
    expect(unlockThrough.layers[1]!.pointerEvents).toBeUndefined();
    expect(unlockThrough.activeLayerId).toBe("l0");
    expect(
      applyCommand(unlockThrough, {
        type: "set-layer-pointer-events",
        layerId: "l1",
        pointerEvents: "auto",
      }),
    ).toBe(unlockThrough);

    const hidden = applyCommand(doc, { type: "set-layer-visible", layerId: "l0", visible: false });
    const unlockedHidden = applyCommand(hidden, {
      type: "set-layer-pointer-events",
      layerId: "l0",
      pointerEvents: "auto",
    });
    expect(unlockedHidden.activeLayerId).toBe("l2");
    const detached = applyCommand(doc, { type: "set-layer-detached", layerId: "l1", detached: true });
    const unlockedDetached = applyCommand(detached, {
      type: "set-layer-pointer-events",
      layerId: "l1",
      pointerEvents: "auto",
    });
    expect(unlockedDetached.activeLayerId).toBe("l2");
    expect(
      describeCommand({
        type: "set-layer-pointer-events",
        layerId: "l0",
        pointerEvents: "none",
      }),
    ).toBe("set-layer-pointer-events l0 none");

    const history = createHistory(doc);
    expect(
      history.apply({
        type: "set-layer-pointer-events",
        layerId: "l2",
        pointerEvents: "none",
      }),
    ).toBe(true);
    expect(history.doc.activeLayerId).toBe("l1");
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.redo()).toBe(true);
    expect(history.doc.activeLayerId).toBe("l1");
    expect(history.doc.layers[2]!.pointerEvents).toBe("none");
  });

  test("set-layer-world validates finite x/y, clears null/(0,0), and no-ops identical values", () => {
    const doc = threeLayerDoc();
    for (const bad of [
      { x: Number.NaN, y: 0 },
      { x: 0, y: Number.POSITIVE_INFINITY },
      { x: 0, y: 0, z: 1 },
      { x: 0 },
      null,
      "0,0",
    ]) {
      if (bad === null) continue; // null is valid clear
      expect(
        validateCommand(doc, {
          type: "set-layer-world",
          layerId: "l0",
          world: bad as unknown as LayerWorld,
        }),
      ).toContain("world must be a plain object");
    }
    expect(
      validateCommand(doc, { type: "set-layer-world", layerId: "missing", world: null }),
    ).toContain("unknown layer");
    const polluted = JSON.parse('{"x":1,"y":2,"__proto__":{"p":1}}') as LayerWorld;
    expect(
      validateCommand(doc, { type: "set-layer-world", layerId: "l0", world: polluted }),
    ).toContain("world must be a plain object");

    const moved = applyCommand(doc, {
      type: "set-layer-world",
      layerId: "l0",
      world: { x: -40, y: 25 },
    });
    expect(moved.layers[0]!.world).toEqual({ x: -40, y: 25 });
    expect(
      applyCommand(moved, {
        type: "set-layer-world",
        layerId: "l0",
        world: { x: -40, y: 25 },
      }),
    ).toBe(moved);
    const cleared = applyCommand(moved, {
      type: "set-layer-world",
      layerId: "l0",
      world: { x: 0, y: 0 },
    });
    expect("world" in cleared.layers[0]!).toBe(false);
    expect(
      applyCommand(cleared, { type: "set-layer-world", layerId: "l0", world: { x: 0, y: 0 } }),
    ).toBe(cleared);
    expect(applyCommand(cleared, { type: "set-layer-world", layerId: "l0", world: null })).toBe(cleared);
    expect(
      describeCommand({ type: "set-layer-world", layerId: "l0", world: null }),
    ).toBe("set-layer-world l0 default");
    expect(
      describeCommand({ type: "set-layer-world", layerId: "l0", world: { x: 1, y: -2 } }),
    ).toBe("set-layer-world l0 1,-2");

    const history = createHistory(doc);
    expect(
      history.apply({ type: "set-layer-world", layerId: "l1", world: { x: 8, y: -3 } }),
    ).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[1]!.world).toEqual({ x: 8, y: -3 });
  });

  test("insert-layer validates/canonicalizes new fields and hidden/through inserts do not steal active", () => {
    const doc = threeLayerDoc();
    const nodes = {
      "new-root": { kind: "pipe" as const, id: "new-root", flowAxis: "x" as const, children: ["np"] },
      np: { kind: "pane" as const, id: "np" },
    };
    const invalid: LayoutCommand[] = [
      { type: "insert-layer", layer: { id: "N", rootId: "new-root", activePaneId: null, name: "  " }, nodes },
      { type: "insert-layer", layer: { id: "N", rootId: "new-root", activePaneId: null, opacity: 2 }, nodes },
      { type: "insert-layer", layer: { id: "N", rootId: "new-root", activePaneId: null, pointerEvents: "no" as unknown as "none" }, nodes },
      { type: "insert-layer", layer: { id: "N", rootId: "new-root", activePaneId: null, world: { x: 1, y: 2, extra: 3 } as unknown as LayerWorld }, nodes },
    ];
    for (const command of invalid) {
      expect(validateCommand(doc, command)).not.toBeNull();
      expect(applyCommand(doc, command)).toBe(doc);
    }

    const inserted = applyCommand(doc, {
      type: "insert-layer",
      layer: {
        id: "new",
        rootId: "new-root",
        activePaneId: "np",
        name: "  New Layer  ",
        opacity: 0.25,
        world: { x: 33, y: -12 },
      },
      nodes,
    });
    expect(inserted.layers[3]).toMatchObject({
      id: "new",
      name: "New Layer",
      opacity: 0.25,
      world: { x: 33, y: -12 },
    });
    expect(inserted.activeLayerId).toBe("new");

    const hidden = applyCommand(doc, {
      type: "insert-layer",
      layer: {
        id: "hidden",
        rootId: "hidden-root",
        activePaneId: null,
        visible: false,
        name: "Hidden",
        opacity: 1,
        pointerEvents: "auto",
        world: { x: 0, y: 0 },
      },
      nodes: {
        "hidden-root": { kind: "pipe", id: "hidden-root", flowAxis: "x", children: [] },
      },
    });
    expect(hidden.activeLayerId).toBe("l2");
    expect("opacity" in hidden.layers[3]!).toBe(false);
    expect("pointerEvents" in hidden.layers[3]!).toBe(false);
    expect("world" in hidden.layers[3]!).toBe(false);
    expect(hidden.layers[3]!.name).toBe("Hidden");

    const through = applyCommand(doc, {
      type: "insert-layer",
      layer: {
        id: "through",
        rootId: "through-root",
        activePaneId: null,
        pointerEvents: "none",
        world: { x: 5, y: 6 },
      },
      nodes: {
        "through-root": { kind: "pipe", id: "through-root", flowAxis: "x", children: [] },
      },
    });
    expect(through.activeLayerId).toBe("l2");
    expect(through.layers[3]!.pointerEvents).toBe("none");
    expect(through.layers[3]!.world).toEqual({ x: 5, y: 6 });
  });
});

describe("layer view / branch integration", () => {
  test("ViewLayer exposes resolved optional fields and fresh world copies", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          name: "Main",
          opacity: 0.4,
          world: { x: 10, y: -5 },
          root: { kind: "pipe", id: "r0", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
        },
        {
          id: "through",
          pointerEvents: "none",
          world: { x: 1, y: 2 },
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [] },
        },
        {
          id: "hidden",
          visible: false,
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
        {
          id: "detached",
          detached: true,
          root: { kind: "pipe", id: "r3", flowAxis: "x", children: [] },
        },
      ],
    });
    const view = createLayoutView(doc);
    const main = view.layerById.get("main")!;
    expect(main).toMatchObject({
      name: "Main",
      opacity: 0.4,
      pointerEvents: "auto",
      interactive: true,
      world: { x: 10, y: -5 },
    });
    expect(main.world).not.toBe(doc.layers[0]!.world);
    const through = view.layerById.get("through")!;
    expect(through).toMatchObject({
      opacity: 1,
      pointerEvents: "none",
      interactive: false,
      world: { x: 1, y: 2 },
    });
    expect("name" in through).toBe(false);
    expect(view.layerById.get("hidden")!.interactive).toBe(false);
    expect(view.layerById.get("detached")!.interactive).toBe(false);
    expect(view.layerById.get("hidden")!.world).toEqual({ x: 0, y: 0 });
  });

  test("branch payloads never include layer-only fields; interactive helpers keep fallbacks safe", () => {
    const doc = threeLayerDoc();
    const named = applyCommand(doc, {
      type: "set-layer-name",
      layerId: "l2",
      name: "Named Layer",
    });
    const withFields = applyCommand(
      applyCommand(named, {
        type: "set-layer-opacity",
        layerId: "l2",
        opacity: 0.5,
      }),
      { type: "set-layer-world", layerId: "l2", world: { x: 4, y: 8 } },
    );
    const payload = serializeBranch(withFields, "r2");
    expect(payload).not.toBeNull();
    const text = JSON.stringify(payload);
    expect(text).not.toContain("pointerEvents");
    expect(text).not.toContain('"opacity":0.5');
    expect(text).not.toContain('"world":');
    expect(text).not.toContain("Named Layer");

    const malformed = [
      { id: "a", rootId: "ra", activePaneId: null, pointerEvents: "none" } as Layer,
      { id: "b", rootId: "rb", activePaneId: null, visible: false } as Layer,
    ];
    expect(interactiveActiveLayerId(malformed, "a")).toBe("a"); // no interactive -> topmost live fallback
    const toRepair = [...malformed].map((layer) => ({ ...layer }));
    ensureInteractiveLiveLayer(toRepair);
    expect(toRepair[0]!.pointerEvents).toBeUndefined();
    expect(interactiveActiveLayerId(toRepair, "b")).toBe("a");
  });

  test("ViewLayer exposes resolved window copies and focus skips minimized layers", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          root: { kind: "pipe", id: "rm", flowAxis: "x", children: [{ kind: "pane", id: "pm" }] },
          activePaneId: "pm",
        },
        {
          id: "win",
          window: { width: 420, height: 320, state: "maximized" },
          world: { x: 50, y: 60 },
          root: { kind: "pipe", id: "rw", flowAxis: "x", children: [{ kind: "pane", id: "p1" }, { kind: "pane", id: "p2" }] },
          activePaneId: "p1",
        },
        {
          id: "min",
          window: { width: 300, height: 200, state: "minimized" },
          root: { kind: "pipe", id: "rn", flowAxis: "x", children: [{ kind: "pane", id: "pn" }, { kind: "pane", id: "pn2" }] },
          activePaneId: "pn",
        },
      ],
    });
    const view = createLayoutView(doc);
    expect(view.layerById.get("main")!.window).toBeNull();
    const win = view.layerById.get("win")!;
    expect(win.window).toEqual({ width: 420, height: 320, state: "maximized" });
    expect(win.window).not.toBe(doc.layers[1]!.window);
    expect(win.interactive).toBe(true);
    const min = view.layerById.get("min")!;
    expect(min.window).toEqual({ width: 300, height: 200, state: "minimized" });
    expect(min.interactive).toBe(false);
    expect(win.world).not.toBe(doc.layers[1]!.world);

    expect(
      validateCommand(doc, { type: "focus-layer", layerId: "min" }),
    ).toContain("minimized");
    expect(applyCommand(doc, { type: "focus-layer", layerId: "min" })).toBe(doc);
    const focused = applyCommand(doc, { type: "focus-pane", paneId: "p2" });
    expect(focused.activeLayerId).toBe("win");
    expect(focused.layers.find((layer) => layer.id === "win")!.activePaneId).toBe("p2");
    expect(focused.layers.find((layer) => layer.id === "min")!.activePaneId).toBe("pn");
    // Focusing a pane inside a minimized window only updates its layer focus.
    const focusedMin = applyCommand(focused, { type: "focus-pane", paneId: "pn2" });
    expect(focusedMin.activeLayerId).toBe("win");
    expect(focusedMin.layers.find((layer) => layer.id === "min")!.activePaneId).toBe("pn2");
  });
});
