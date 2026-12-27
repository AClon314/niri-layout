import { expect, test, type Page } from "@playwright/test";

/**
 * Demo infinite-canvas integration: world-space layer frames, live canvas
 * bounds, real Alt+middle panning/clamping in four directions, camera
 * fit/reveal/focus-layer reveal, inputExclusive/document guards and pan
 * lifecycle cleanup.
 */

interface Point {
  x: number;
  y: number;
}

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(260);
}

async function applyCommands(page: Page, commands: unknown[]): Promise<void> {
  await page.evaluate((cmds) => {
    const demo = window.__niriDemo;
    for (const command of cmds) {
      demo.history.apply(command as never);
    }
    demo.handle.layout.update(demo.history.doc);
  }, commands);
  await page.waitForTimeout(140);
}

async function getCamera(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => window.__niriDemo.handle.controls.getCamera());
}

async function getCanvasBounds(page: Page): Promise<{ left: number; top: number; right: number; bottom: number } | null> {
  return page.evaluate(() => window.__niriDemo.handle.controls.getCanvasBounds());
}

async function blurActive(page: Page): Promise<void> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
}

async function altMiddleDrag(page: Page, from: Point, to: Point, steps = 6): Promise<void> {
  await page.keyboard.down("Alt");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
}

async function rootBox(page: Page) {
  const box = await page.locator("#layout").boundingBox();
  if (!box) throw new Error("missing #layout box");
  return box;
}

async function visibleLayersOffscreen(page: Page): Promise<boolean[]> {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".nl-root")!.getBoundingClientRect();
    return Array.from(document.querySelectorAll<HTMLElement>(".nl-layer"))
      .filter((el) => el.dataset.layerHidden !== "true")
      .map((el) => {
        const rect = el.getBoundingClientRect();
        const intersects =
          rect.right > root.left + 1 &&
          rect.left < root.right - 1 &&
          rect.bottom > root.top + 1 &&
          rect.top < root.bottom - 1;
        return !intersects;
      });
  });
}

async function anyVisibleLayerInView(page: Page): Promise<boolean> {
  const offscreen = await visibleLayersOffscreen(page);
  return offscreen.some((value) => value === false);
}

async function dragUntilClamp(
  page: Page,
  from: Point,
  to: Point,
  axis: "x" | "y",
  expected: number,
): Promise<{ x: number; y: number }> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const before = await getCamera(page);
    await altMiddleDrag(page, from, to);
    const after = await getCamera(page);
    if (attempt > 0 && after.x === before.x && after.y === before.y) break;
  }
  const clamped = await getCamera(page);
  expect(clamped[axis]).toBeCloseTo(expected, 3);
  // Continuing to drag past the clamp leaves the camera unchanged.
  await altMiddleDrag(page, from, to);
  expect(await getCamera(page)).toEqual(clamped);
  return clamped;
}

test("canvas stage: bounds = live layer frames; Alt+middle pans/clamps 4 ways, fits/reveals, focusLayer reveals", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);

  // Stage structure and geometry-backed bounds exclude the hidden overlay.
  await expect(page.locator(".nl-root > .nl-canvas > .nl-layer")).toHaveCount(6);
  const initial = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const handle = demo.handle;
    const geometry = handle.layout.geometry;
    const doc = demo.doc();
    const live = doc.layers.filter((layer) => layer.visible !== false && layer.detached !== true);
    const frames = live.map((layer) => geometry.layerById.get(layer.id)!.frame);
    const union = frames.reduce(
      (acc, frame) => ({
        left: Math.min(acc.left, frame.x),
        top: Math.min(acc.top, frame.y),
        right: Math.max(acc.right, frame.x + frame.width),
        bottom: Math.max(acc.bottom, frame.y + frame.height),
      }),
      { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
    return {
      bounds: handle.controls.getCanvasBounds(),
      union,
      viewport: {
        width: handle.layout.options.viewportWidth,
        height: handle.layout.options.viewportHeight,
      },
      canvasParent: document.querySelector(".nl-canvas")?.parentElement?.classList.contains("nl-root"),
      layersParentCanvas: Array.from(document.querySelectorAll(".nl-layer")).every(
        (el) => el.parentElement?.classList.contains("nl-canvas"),
      ),
    };
  });
  expect(initial.canvasParent).toBe(true);
  expect(initial.layersParentCanvas).toBe(true);
  expect(initial.bounds).toEqual(initial.union);
  expect(initial.bounds).toEqual({
    left: 0,
    top: 0,
    right: initial.viewport.width,
    bottom: initial.viewport.height,
  });

  // Move the hidden overlay far right/down: hidden frames stay out of bounds.
  await applyCommands(page, [
    { type: "set-layer-world", layerId: "overlay", world: { x: 1800, y: 800 } },
  ]);
  expect(await getCanvasBounds(page)).toEqual(initial.bounds);

  // Show it: bounds become the union of both live frames (including its world origin).
  await applyCommands(page, [{ type: "set-layer-visible", layerId: "overlay", visible: true }]);
  const vw = initial.viewport.width;
  const vh = initial.viewport.height;
  const bothBounds = { left: 0, top: 0, right: 1800 + vw, bottom: 800 + vh };
  expect(await getCanvasBounds(page)).toEqual(bothBounds);
  const unionAfterShow = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const geometry = demo.handle.layout.geometry;
    const frames = demo
      .doc()
      .layers.filter((layer) => layer.visible !== false && layer.detached !== true)
      .map((layer) => geometry.layerById.get(layer.id)!.frame);
    return {
      left: Math.min(...frames.map((frame) => frame.x)),
      top: Math.min(...frames.map((frame) => frame.y)),
      right: Math.max(...frames.map((frame) => frame.x + frame.width)),
      bottom: Math.max(...frames.map((frame) => frame.y + frame.height)),
    };
  });
  expect(await getCanvasBounds(page)).toEqual(unionAfterShow);

  // Detached layers are excluded from canvas bounds too.
  await applyCommands(page, [{ type: "set-layer-detached", layerId: "overlay", detached: true }]);
  expect(await getCanvasBounds(page)).toEqual(initial.bounds);
  await applyCommands(page, [{ type: "set-layer-detached", layerId: "overlay", detached: false }]);
  expect(await getCanvasBounds(page)).toEqual(bothBounds);

  // Real Alt+middle pan: content follows the cursor, camera + canvas transform move.
  await blurActive(page);
  const startPoint = await (async () => {
    const box = await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').boundingBox();
    if (!box) throw new Error("missing graph pane");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })();
  const beforePan = await getCamera(page);
  await page.mouse.move(startPoint.x, startPoint.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.move(startPoint.x + 120, startPoint.y + 60, { steps: 6 });
  const moved = await getCamera(page);
  expect(moved).toEqual({ x: beforePan.x - 120, y: beforePan.y - 60 });
  const transform = await page.locator(".nl-canvas").evaluate((el) => (el as HTMLElement).style.transform);
  expect(transform).toBe(`translate3d(${-moved.x}px, ${-moved.y}px, 0px)`);
  expect(transform).not.toBe("none");
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-canvas-panning", "true");

  // Plain middle drag never pans.
  await page.evaluate(() => window.__niriDemo.handle.controls.setCamera({ x: 0, y: 0 }));
  await page.mouse.move(startPoint.x, startPoint.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(startPoint.x - 80, startPoint.y - 50, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  expect(await getCamera(page)).toEqual({ x: 0, y: 0 });

  // Clamp bounds from the content bbox expanded by one viewport per side.
  const bounds = bothBounds;
  const clamp = {
    minX: bounds.left - vw,
    maxX: bounds.right,
    minY: bounds.top - vh,
    maxY: bounds.bottom,
  };
  const root = await rootBox(page);
  const panY = root.y + Math.min(220, root.height * 0.32);
  const panX = root.x + root.width * 0.5;
  const horizontalLeft = { x: root.x + 18, y: panY };
  const horizontalRight = { x: root.x + root.width - 18, y: panY };
  const verticalTop = { x: panX, y: root.y + 18 };
  const verticalBottom = { x: panX, y: root.y + root.height - 18 };

  // Drag right → camera x clamps to minX; all layers leave the right edge.
  const atMinX = await dragUntilClamp(page, horizontalLeft, horizontalRight, "x", clamp.minX);
  expect((await visibleLayersOffscreen(page)).every(Boolean)).toBe(true);
  await altMiddleDrag(page, horizontalRight, horizontalLeft);
  const afterReverseRight = await getCamera(page);
  expect(afterReverseRight.x).toBeGreaterThan(atMinX.x);
  expect(await anyVisibleLayerInView(page)).toBe(true);

  // Drag left → camera x clamps to maxX; all layers leave the left edge.
  await page.evaluate(() => window.__niriDemo.handle.controls.setCamera({ x: 0, y: 0 }));
  const atMaxX = await dragUntilClamp(page, horizontalRight, horizontalLeft, "x", clamp.maxX);
  expect((await visibleLayersOffscreen(page)).every(Boolean)).toBe(true);
  await altMiddleDrag(page, horizontalLeft, horizontalRight);
  expect((await getCamera(page)).x).toBeLessThan(atMaxX.x);

  // Drag down → camera y clamps to minY; all layers leave the bottom edge.
  await page.evaluate(() => window.__niriDemo.handle.controls.setCamera({ x: 0, y: 0 }));
  const atMinY = await dragUntilClamp(page, verticalTop, verticalBottom, "y", clamp.minY);
  expect(atMinY.y).toBeCloseTo(clamp.minY, 3);
  expect((await visibleLayersOffscreen(page)).every(Boolean)).toBe(true);
  await altMiddleDrag(page, verticalBottom, verticalTop);
  expect((await getCamera(page)).y).toBeGreaterThan(atMinY.y);

  // Drag up → camera y clamps to maxY; all layers leave the top edge.
  await page.evaluate(() => window.__niriDemo.handle.controls.setCamera({ x: 0, y: 0 }));
  const atMaxY = await dragUntilClamp(page, verticalBottom, verticalTop, "y", clamp.maxY);
  expect((await visibleLayersOffscreen(page)).every(Boolean)).toBe(true);
  await altMiddleDrag(page, verticalTop, verticalBottom);
  expect((await getCamera(page)).y).toBeLessThan(atMaxY.y);

  // revealLayer brings the off-screen overlay frame back into view.
  await page.evaluate((camera) => window.__niriDemo.handle.controls.setCamera(camera), {
    x: clamp.maxX,
    y: clamp.maxY,
  });
  await page.evaluate(() => window.__niriDemo.handle.controls.revealLayer("overlay"));
  expect(await getCamera(page)).toEqual({ x: 1800, y: 800 });
  const overlayVisible = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".nl-root")!.getBoundingClientRect();
    const rect = document
      .querySelector<HTMLElement>('.nl-layer[data-layer-id="overlay"]')!
      .getBoundingClientRect();
    return rect.left >= root.left - 1 && rect.top >= root.top - 1 && rect.right <= root.right + 1 && rect.bottom <= root.bottom + 1;
  });
  expect(overlayVisible).toBe(true);

  // fitCamera centers the live-layer bbox (both frames): (1800/2, 800/2).
  await page.evaluate(() => window.__niriDemo.handle.controls.fitCamera());
  expect(await getCamera(page)).toEqual({ x: 900, y: 400 });

  // focusLayer reveals the newly focused layer (workbench pulled back from off-screen).
  await applyCommands(page, [{ type: "focus-layer", layerId: "overlay" }]);
  await page.evaluate(() => window.__niriDemo.handle.controls.setCamera({ x: 1800, y: 800 }));
  expect(await page.evaluate(() => window.__niriDemo.runAction("layers"))).toBe(true);
  await expect(page.locator("#layers")).toBeVisible();
  await page.locator('#layer-list .layer-row[data-layer-id="workbench"]').click();
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().activeLayerId))
    .toBe("workbench");
  await expect.poll(async () => (await getCamera(page)).x).toBe(0);
  expect(await getCamera(page)).toEqual({ x: 0, y: 0 });
  expect(errors).toEqual([]);
});

test("canvas pan guards: inputExclusive/document block pan, Escape/pointerup clear state, document transform none", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  const root = await rootBox(page);
  const point = { x: root.x + root.width * 0.5, y: root.y + root.height * 0.4 };

  // Escape aborts an in-flight Alt+middle pan and clears data-canvas-panning.
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.move(point.x - 60, point.y - 20, { steps: 4 });
  expect(await getCamera(page)).not.toEqual({ x: 0, y: 0 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");

  // inputExclusive blocks Alt+middle pan entirely.
  await page.evaluate(() => {
    window.__niriDemo.handle.controls.setCamera({ x: 0, y: 0 });
    window.__niriDemo.handle.controls.setInputExclusive(true);
  });
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.move(point.x - 100, point.y - 40, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  expect(await getCamera(page)).toEqual({ x: 0, y: 0 });
  await page.evaluate(() => window.__niriDemo.handle.controls.setInputExclusive(false));

  // document presentation resets the canvas transform to none and blocks pan.
  await page.evaluate(() => window.__niriDemo.handle.controls.setCamera({ x: 100, y: 50 }));
  expect(await page.locator(".nl-canvas").evaluate((el) => (el as HTMLElement).style.transform)).toBe(
    "translate3d(-100px, -50px, 0px)",
  );
  await page.evaluate(() => window.__niriDemo.setPresentation("document"));
  await expect(page.locator("html")).toHaveAttribute("data-nl-presentation", "document");
  expect(await page.locator(".nl-canvas").evaluate((el) => (el as HTMLElement).style.transform)).toBe("none");
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.move(point.x + 80, point.y + 30, { steps: 4 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  expect(await getCamera(page)).toEqual({ x: 100, y: 50 });
  expect(await page.locator(".nl-canvas").evaluate((el) => (el as HTMLElement).style.transform)).toBe("none");
  await page.evaluate(() => window.__niriDemo.setPresentation("layout"));
  expect(await page.locator("html")).not.toHaveAttribute("data-nl-presentation", "document");
  expect(await page.locator(".nl-canvas").evaluate((el) => (el as HTMLElement).style.transform)).toBe(
    "translate3d(-100px, -50px, 0px)",
  );
});

test("layers panel follow pinning and linked move-elements via Alt+middle with single undo", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);

  // Open Layers panel and reveal overlay as a compact window so both layers are visible.
  await page.keyboard.press("Alt+Shift+L");
  await expect(page.locator("#layers")).toBeVisible();
  await applyCommands(page, [
    { type: "set-layer-visible", layerId: "overlay", visible: true },
    { type: "set-layer-window", layerId: "overlay", window: { width: 340, height: 220 } },
    { type: "set-layer-world", layerId: "overlay", world: { x: 80, y: 60 } },
    { type: "focus-layer", layerId: "workbench" },
  ]);

  const overlayRow = page.locator('#layer-list .layer-row[data-layer-id="overlay"]');
  const workbenchRow = page.locator('#layer-list .layer-row[data-layer-id="workbench"]');
  const overlayLayer = page.locator('.nl-layer[data-layer-id="overlay"]');
  const workbenchLayer = page.locator('.nl-layer[data-layer-id="workbench"]');

  // 1. Toggle follow off on overlay -> pins it to viewport during Alt+middle camera pan.
  await expect(workbenchLayer).toHaveAttribute("data-layer-follow", "true");
  await overlayRow.locator('[data-layer-action="toggle-follow"]').click();
  await expect(overlayRow).toHaveAttribute("data-layer-follow", "false");
  await expect(overlayRow).toHaveClass(/is-pinned/);
  await expect(overlayLayer).toHaveAttribute("data-layer-follow", "false");
  await expect(overlayLayer).toHaveClass(/is-layer-pinned/);
  expect(
    await page.evaluate(
      () => window.__niriDemo.doc().layers.find((layer) => layer.id === "overlay")?.follow,
    ),
  ).toBe(false);

  const beforePanRects = await page.evaluate(() => {
    const wb = document
      .querySelector<HTMLElement>('.nl-layer[data-layer-id="workbench"]')!
      .getBoundingClientRect();
    const ov = document
      .querySelector<HTMLElement>('.nl-layer[data-layer-id="overlay"]')!
      .getBoundingClientRect();
    return {
      workbench: { left: Math.round(wb.left), top: Math.round(wb.top) },
      overlay: { left: Math.round(ov.left), top: Math.round(ov.top) },
    };
  });

  const root = await rootBox(page);
  const dragStart = { x: root.x + root.width * 0.4, y: root.y + root.height * 0.65 };
  await blurActive(page);
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.move(dragStart.x - 120, dragStart.y - 70, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-canvas-panning", "true");

  expect(await getCamera(page)).toEqual({ x: 120, y: 70 });
  const afterPanRects = await page.evaluate(() => {
    const wb = document
      .querySelector<HTMLElement>('.nl-layer[data-layer-id="workbench"]')!
      .getBoundingClientRect();
    const ov = document
      .querySelector<HTMLElement>('.nl-layer[data-layer-id="overlay"]')!
      .getBoundingClientRect();
    return {
      workbench: { left: Math.round(wb.left), top: Math.round(wb.top) },
      overlay: { left: Math.round(ov.left), top: Math.round(ov.top) },
    };
  });
  // workbench (follow:true) panned by (-120, -70); overlay (follow:false) stayed pinned in viewport.
  expect(afterPanRects.workbench.left).toBe(beforePanRects.workbench.left - 120);
  expect(afterPanRects.workbench.top).toBe(beforePanRects.workbench.top - 70);
  expect(afterPanRects.overlay.left).toBe(beforePanRects.overlay.left);
  expect(afterPanRects.overlay.top).toBe(beforePanRects.overlay.top);

  // Undo restores follow:true on overlay.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(overlayRow).toHaveAttribute("data-layer-follow", "true");
  await expect(overlayLayer).toHaveAttribute("data-layer-follow", "true");
  await expect(overlayLayer).not.toHaveClass(/is-layer-pinned/);
  expect(
    await page.evaluate(
      () => window.__niriDemo.doc().layers.find((layer) => layer.id === "overlay")?.follow,
    ),
  ).toBeUndefined();

  // 2. Pin overlay again and link both workbench + overlay as draggable -> Alt+middle runs move-elements.
  await overlayRow.locator('[data-layer-action="toggle-follow"]').click();
  await expect(overlayLayer).toHaveAttribute("data-layer-follow", "false");
  await workbenchRow.locator('[data-layer-action="toggle-draggable"]').click();
  await overlayRow.locator('[data-layer-action="toggle-draggable"]').click();
  await expect(workbenchRow).toHaveAttribute("data-draggable", "true");
  await expect(overlayRow).toHaveAttribute("data-draggable", "true");
  await expect(page.locator('#layers [data-panel-action="clear-draggable"]')).toBeVisible();

  const beforeMove = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const wb = demo.doc().layers.find((layer) => layer.id === "workbench")!;
    const ov = demo.doc().layers.find((layer) => layer.id === "overlay")!;
    return {
      camera: demo.handle.controls.getCamera(),
      entries: demo.history.entries.length,
      workbenchWorld: wb.world ?? { x: 0, y: 0 },
      overlayWorld: ov.world ?? { x: 0, y: 0 },
    };
  });

  await blurActive(page);
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).toHaveAttribute("data-elements-moving", "true");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-canvas-panning", "true");
  await page.mouse.move(dragStart.x + 90, dragStart.y + 50, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-elements-moving", "true");

  const afterMove = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const wb = demo.doc().layers.find((layer) => layer.id === "workbench")!;
    const ov = demo.doc().layers.find((layer) => layer.id === "overlay")!;
    return {
      camera: demo.handle.controls.getCamera(),
      entries: demo.history.entries.length,
      workbenchWorld: wb.world ?? { x: 0, y: 0 },
      overlayWorld: ov.world ?? { x: 0, y: 0 },
    };
  });
  expect(afterMove.camera).toEqual(beforeMove.camera);
  expect(afterMove.entries).toBe(beforeMove.entries + 1);
  expect(afterMove.workbenchWorld).toEqual({
    x: beforeMove.workbenchWorld.x + 90,
    y: beforeMove.workbenchWorld.y + 50,
  });
  expect(afterMove.overlayWorld).toEqual({
    x: beforeMove.overlayWorld.x + 90,
    y: beforeMove.overlayWorld.y + 50,
  });

  // Single undo reverts both layers' world offsets together.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return {
          workbenchWorld: doc.layers.find((layer) => layer.id === "workbench")!.world ?? {
            x: 0,
            y: 0,
          },
          overlayWorld: doc.layers.find((layer) => layer.id === "overlay")!.world ?? {
            x: 0,
            y: 0,
          },
        };
      }),
    )
    .toEqual({
      workbenchWorld: beforeMove.workbenchWorld,
      overlayWorld: beforeMove.overlayWorld,
    });

  // Clicking clear-draggable clears linked layers and restores Alt+middle pan-canvas.
  await page.locator('#layers [data-panel-action="clear-draggable"]').click();
  await expect(workbenchRow).toHaveAttribute("data-draggable", "false");
  await expect(overlayRow).toHaveAttribute("data-draggable", "false");
  await expect(page.locator('#layers [data-panel-action="clear-draggable"]')).toBeHidden();
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.getMoveLinkedLayers())).toEqual(
    [],
  );

  const camBeforeRestorePan = await getCamera(page);
  await blurActive(page);
  await page.mouse.move(dragStart.x, dragStart.y);
  await page.keyboard.down("Alt");
  await page.mouse.down({ button: "middle" });
  await expect(page.locator(".nl-root")).toHaveAttribute("data-canvas-panning", "true");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-elements-moving", "true");
  await page.mouse.move(dragStart.x + 60, dragStart.y + 30, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  expect(await getCamera(page)).toEqual({
    x: camBeforeRestorePan.x - 60,
    y: camBeforeRestorePan.y - 30,
  });
  expect(errors).toEqual([]);
});
