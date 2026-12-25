import { describe, expect, test } from "bun:test";
import {
  DEFAULT_LAYOUT_OPTIONS,
  canvasCameraForRect,
  canvasFrameForLayer,
  clampCanvasCamera,
  computeCanvasBounds,
  computeGeometry,
  createLayout,
  panCanvasCamera,
  resolveCameraBounds,
  type CanvasBounds,
  type CanvasRect,
  type Layer,
} from "../src/index.ts";

describe("canvas bounds", () => {
  test("computeCanvasBounds handles empty, invalid and multi-layer frames", () => {
    expect(computeCanvasBounds([])).toBeNull();
    expect(
      computeCanvasBounds([
        { x: Number.NaN, y: 0, width: 10, height: 10 },
        { x: 0, y: Number.POSITIVE_INFINITY, width: 10, height: 10 },
        { x: 0, y: 0, width: 0, height: 10 },
        { x: 0, y: 0, width: 10, height: -2 },
      ]),
    ).toBeNull();

    expect(computeCanvasBounds([{ x: 10, y: 20, width: 100, height: 50 }])).toEqual({
      left: 10,
      top: 20,
      right: 110,
      bottom: 70,
    });
    expect(
      computeCanvasBounds([
        { x: -100, y: 40, width: 200, height: 60 },
        { x: 150, y: -20, width: 100, height: 80 },
        { x: 0, y: 0, width: 0, height: 0 },
      ]),
    ).toEqual({ left: -100, top: -20, right: 250, bottom: 100 });
  });

  test("canvasFrameForLayer uses resolved world and viewport safely", () => {
    expect(canvasFrameForLayer({}, 800, 600)).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
    expect(canvasFrameForLayer({ world: { x: -12, y: 34 } }, 800, 600)).toEqual({
      x: -12,
      y: 34,
      width: 800,
      height: 600,
    });
    expect(canvasFrameForLayer({ world: { x: 0, y: 0 } }, 800, 600)).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    });
    const malformed = {
      world: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
    } as unknown as Pick<Layer, "world">;
    expect(canvasFrameForLayer(malformed, Number.NaN, -5)).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  test("canvasFrameForLayer honors window size, world origin and maximized viewport frame", () => {
    expect(
      canvasFrameForLayer({ world: { x: 12, y: -8 }, window: { width: 320, height: 240 } }, 800, 600),
    ).toEqual({ x: 12, y: -8, width: 320, height: 240 });
    expect(
      canvasFrameForLayer(
        { world: { x: 12, y: -8 }, window: { width: 320, height: 240, state: "minimized" } },
        800,
        600,
      ),
    ).toEqual({ x: 12, y: -8, width: 320, height: 240 });
    expect(
      canvasFrameForLayer(
        { world: { x: 12, y: -8 }, window: { width: 320, height: 240, state: "maximized" } },
        800,
        600,
      ),
    ).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    expect(
      canvasFrameForLayer(
        { world: { x: 5, y: 6 }, window: { width: -1, height: 10 } as never },
        800,
        600,
      ),
    ).toEqual({ x: 5, y: 6, width: 800, height: 600 });
    expect(
      canvasFrameForLayer(
        { window: { width: 320, height: 240, state: "maximized" } },
        Number.NaN,
        -5,
      ),
    ).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe("camera bounds and clamping", () => {
  const viewport = { width: 800, height: 600 };
  const content: CanvasBounds = { left: 0, top: 0, right: 800, bottom: 600 };

  test("single layer expands each side by 100% of the viewport", () => {
    const bounds = resolveCameraBounds(content, viewport);
    expect(bounds).toEqual({
      minX: -800,
      maxX: 800,
      minY: -600,
      maxY: 600,
    });

    // Camera x = right: content just completely leaves the left of the screen.
    expect(clampCanvasCamera({ x: 800, y: 0 }, content, viewport)).toEqual({ x: 800, y: 0 });
    // Camera x = left - vw: content just completely leaves the right of the screen.
    expect(clampCanvasCamera({ x: -800, y: 0 }, content, viewport)).toEqual({ x: -800, y: 0 });

    // All four directions clamp to the allowed domain.
    expect(clampCanvasCamera({ x: 10000, y: 10000 }, content, viewport)).toEqual({
      x: 800,
      y: 600,
    });
    expect(clampCanvasCamera({ x: -10000, y: -10000 }, content, viewport)).toEqual({
      x: -800,
      y: -600,
    });
  });

  test("empty content falls back to the viewport rectangle with ±viewport clamp", () => {
    expect(resolveCameraBounds(null, viewport)).toEqual({
      minX: -800,
      maxX: 800,
      minY: -600,
      maxY: 600,
    });
    expect(clampCanvasCamera({ x: 5000, y: -5000 }, null, viewport)).toEqual({
      x: 800,
      y: -600,
    });
    expect(clampCanvasCamera({ x: 0, y: 0 }, null, viewport)).toEqual({ x: 0, y: 0 });
  });

  test("multi-layer / negative-coordinate content bbox clamps correctly", () => {
    const frames: CanvasRect[] = [
      { x: -300, y: -100, width: 800, height: 600 },
      { x: 200, y: 150, width: 800, height: 600 },
    ];
    const bounds = computeCanvasBounds(frames)!;
    expect(bounds).toEqual({ left: -300, top: -100, right: 1000, bottom: 750 });
    expect(resolveCameraBounds(bounds, viewport)).toEqual({
      minX: -1100,
      maxX: 1000,
      minY: -700,
      maxY: 750,
    });
    expect(clampCanvasCamera({ x: -9999, y: 9999 }, bounds, viewport)).toEqual({
      x: -1100,
      y: 750,
    });
  });

  test("clamp is idempotent and pan never produces NaN", () => {
    const bounds = computeCanvasBounds([
      { x: 100, y: 50, width: 800, height: 600 },
    ]);
    const once = clampCanvasCamera({ x: 40.5, y: -300.25 }, bounds, viewport);
    const twice = clampCanvasCamera(once, bounds, viewport);
    expect(twice).toEqual(once);
    const pannedOnce = panCanvasCamera(once, 20, -15, bounds, viewport);
    expect(panCanvasCamera(pannedOnce, 0, 0, bounds, viewport)).toEqual(pannedOnce);

    // Pan reaches the allowed edges and clamps; repeated pan stays at edge.
    expect(panCanvasCamera({ x: 0, y: 0 }, 100000, -100000, bounds, viewport)).toEqual({
      x: 900,
      y: -550,
    });
    expect(panCanvasCamera({ x: 0, y: 0 }, -100000, 100000, bounds, viewport)).toEqual({
      x: -700,
      y: 650,
    });

    const weird: Array<[number, number]> = [
      [Number.NaN, 0],
      [0, Number.NaN],
      [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
      [Number.NaN, Number.NaN],
    ];
    for (const [x, y] of weird) {
      const clamped = clampCanvasCamera({ x, y }, bounds, viewport);
      expect(Number.isFinite(clamped.x)).toBe(true);
      expect(Number.isFinite(clamped.y)).toBe(true);
      const panned = panCanvasCamera({ x, y }, x, y, bounds, viewport);
      expect(Number.isFinite(panned.x)).toBe(true);
      expect(Number.isFinite(panned.y)).toBe(true);
    }

    // Invalid content and non-positive / non-finite viewports stay finite.
    const badContent = { left: 10, top: 0, right: -10, bottom: 0 } as CanvasBounds;
    for (const vp of [
      { width: 0, height: 0 },
      { width: -100, height: -20 },
      { width: Number.NaN, height: Number.POSITIVE_INFINITY },
    ]) {
      const resolved = resolveCameraBounds(badContent, vp);
      expect(Number.isFinite(resolved.minX)).toBe(true);
      expect(Number.isFinite(resolved.maxX)).toBe(true);
      expect(resolved.minX).toBeLessThanOrEqual(resolved.maxX);
      expect(resolved.minY).toBeLessThanOrEqual(resolved.maxY);
      const clamped = clampCanvasCamera({ x: Number.NaN, y: 5 }, badContent, vp);
      expect(Number.isFinite(clamped.x)).toBe(true);
      expect(Number.isFinite(clamped.y)).toBe(true);
    }
  });

  test("canvasCameraForRect centers and clamps", () => {
    const rect: CanvasRect = { x: 1000, y: 500, width: 100, height: 50 };
    expect(canvasCameraForRect(rect, viewport)).toEqual({
      x: 1000 + 50 - 400,
      y: 500 + 25 - 300,
    });
    // Clamp against explicit smaller content bounds.
    const target = canvasCameraForRect(
      { x: 2000, y: 1000, width: 100, height: 50 },
      viewport,
      { left: 0, top: 0, right: 800, bottom: 600 },
    );
    expect(target).toEqual({ x: 800, y: 600 });
    const inv = canvasCameraForRect(
      { x: Number.NaN, y: 0, width: Number.POSITIVE_INFINITY, height: 10 },
      { width: Number.NaN, height: 0 },
    );
    expect(Number.isFinite(inv.x)).toBe(true);
    expect(Number.isFinite(inv.y)).toBe(true);
  });
});

describe("geometry layer frames and canvasBounds", () => {
  test("frames use world origin while layer-local boxes stay unchanged; bbox excludes hidden/detached", () => {
    const viewportWidth = DEFAULT_LAYOUT_OPTIONS.viewportWidth;
    const viewportHeight = DEFAULT_LAYOUT_OPTIONS.viewportHeight;
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          world: { x: 0, y: 0 },
          root: { kind: "pipe", id: "r-main", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
        },
        {
          id: "hidden",
          visible: false,
          world: { x: 5000, y: 5000 },
          root: { kind: "pipe", id: "r-hidden", flowAxis: "x", children: [{ kind: "pane", id: "b" }] },
        },
        {
          id: "detached",
          detached: true,
          world: { x: -5000, y: -5000 },
          root: { kind: "pipe", id: "r-detached", flowAxis: "x", children: [{ kind: "pane", id: "c" }] },
        },
        {
          id: "through",
          pointerEvents: "none",
          world: { x: -100, y: 50 },
          root: { kind: "pipe", id: "r-through", flowAxis: "x", children: [{ kind: "pane", id: "d" }] },
        },
      ],
    });
    const geometry = computeGeometry(doc);
    expect(geometry.options.viewportWidth).toBe(viewportWidth);
    expect(geometry.layerById.get("main")!.frame).toEqual({
      x: 0,
      y: 0,
      width: viewportWidth,
      height: viewportHeight,
    });
    expect(geometry.layerById.get("through")!.frame).toEqual({
      x: -100,
      y: 50,
      width: viewportWidth,
      height: viewportHeight,
    });
    // Layer-local boxes still use padding, not world coordinates.
    expect(geometry.layerById.get("through")!.root.x).toBe(geometry.options.padding);
    expect(geometry.layerById.get("through")!.root.y).toBe(geometry.options.padding);
    expect(geometry.canvasBounds).toEqual({
      left: -100,
      top: 0,
      right: viewportWidth,
      bottom: 50 + viewportHeight,
    });

    // Pointer-through visible layer alone still contributes to bbox.
    const onlyThrough = createLayout({
      layers: [
        {
          id: "through",
          pointerEvents: "none",
          world: { x: -100, y: 50 },
          root: { kind: "pipe", id: "rt", flowAxis: "x", children: [] },
        },
        {
          id: "live",
          world: { x: 10, y: 20 },
          root: { kind: "pipe", id: "rl", flowAxis: "x", children: [] },
        },
      ],
    });
    const throughGeometry = computeGeometry(onlyThrough);
    expect(throughGeometry.canvasBounds).toEqual(
      computeCanvasBounds([
        throughGeometry.layerById.get("through")!.frame,
        throughGeometry.layerById.get("live")!.frame,
      ]),
    );
    expect(throughGeometry.canvasBounds).not.toBeNull();
    expect(throughGeometry.canvasBounds!.left).toBe(-100);
  });

  test("window layers lay out at window size and maximized fills the viewport frame", () => {
    const viewportWidth = 1000;
    const viewportHeight = 700;
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          world: { x: 0, y: 0 },
          root: { kind: "pipe", id: "r-main", flowAxis: "x", children: [] },
        },
        {
          id: "win",
          world: { x: 120, y: 80 },
          window: { width: 300, height: 200 },
          root: { kind: "pipe", id: "r-win", flowAxis: "x", children: [{ kind: "pane", id: "w1" }] },
        },
        {
          id: "min",
          world: { x: 5000, y: 5000 },
          window: { width: 240, height: 160, state: "minimized" },
          root: { kind: "pipe", id: "r-min", flowAxis: "x", children: [{ kind: "pane", id: "m1" }] },
        },
      ],
    });
    const options = { viewportWidth, viewportHeight, padding: 8, headerSize: 20 };
    const geometry = computeGeometry(doc, options);
    const win = geometry.layerById.get("win")!;
    expect(win.frame).toEqual({ x: 120, y: 80, width: 300, height: 200 });
    expect(win.root.x).toBe(8);
    expect(win.root.y).toBe(8);
    expect(win.root.width).toBe(300 - 16);
    expect(win.root.height).toBe(200 - 16);
    // Window root always displays its strip.
    expect(win.root.stripRect).not.toBeNull();
    expect(win.root.stripHeight).toBe(20);

    const min = geometry.layerById.get("min")!;
    expect(min.frame).toEqual({ x: 5000, y: 5000, width: 240, height: 160 });
    expect(min.root.width).toBe(240 - 16);
    expect(min.root.height).toBe(160 - 16);
    // Minimized window stays in layers geometry but never joins canvasBounds.
    const boundsWithoutMin = computeCanvasBounds([
      geometry.layerById.get("main")!.frame,
      win.frame,
    ]);
    expect(geometry.canvasBounds).toEqual(boundsWithoutMin);
    expect(geometry.canvasBounds).toEqual({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 700,
    });

    const cam = canvasCameraForRect(win.frame, { width: viewportWidth, height: viewportHeight }, geometry.canvasBounds);
    expect(Number.isFinite(cam.x)).toBe(true);
    expect(Number.isFinite(cam.y)).toBe(true);
    expect(canvasCameraForRect(win.frame, { width: viewportWidth, height: viewportHeight })).toEqual({
      x: 120 + 150 - 500,
      y: 80 + 100 - 350,
    });
  });

  test("maximized window uses viewport frame at world origin", () => {
    const viewportWidth = 900;
    const viewportHeight = 600;
    const doc = createLayout({
      activeLayerId: "max",
      layers: [
        {
          id: "max",
          world: { x: 400, y: 300 },
          window: { width: 300, height: 200, state: "maximized" },
          root: { kind: "pipe", id: "r-max", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
        },
      ],
    });
    const geometry = computeGeometry(doc, { viewportWidth, viewportHeight, padding: 10 });
    const max = geometry.layerById.get("max")!;
    expect(max.frame).toEqual({ x: 0, y: 0, width: viewportWidth, height: viewportHeight });
    expect(max.root.x).toBe(10);
    expect(max.root.y).toBe(10);
    expect(max.root.width).toBe(viewportWidth - 20);
    expect(max.root.height).toBe(viewportHeight - 20);
    expect(geometry.canvasBounds).toEqual({
      left: 0,
      top: 0,
      right: viewportWidth,
      bottom: viewportHeight,
    });
  });

  test("canvasBounds is null when no live layer frames exist", () => {
    const geometry = computeGeometry({
      version: "0.1.0",
      layers: [],
      nodes: {},
      activeLayerId: "",
    });
    expect(geometry.canvasBounds).toBeNull();
    expect(geometry.layers).toEqual([]);
  });
});
