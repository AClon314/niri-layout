import { expect, test, type Page } from "@playwright/test";

/**
 * First-class window layers (`Layer.window` + `Layer.world`):
 * Alt+V detaches a pane into a window layer rendered inside the main canvas,
 * with a draggable root strip, edge resize handles, minimize/maximize/dock/close
 * actions, persistence and camera/HUD behavior.
 */

interface WindowLayerView {
  id: string;
  rootId: string;
  world?: { x: number; y: number };
  window?: { width: number; height: number; state?: "minimized" | "maximized" };
  activePaneId?: string | null;
  detached?: boolean;
}

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function floatGraph(page: Page): Promise<WindowLayerView> {
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  await page.keyboard.press("Alt+v");
  const layer = page.locator('.nl-layer[data-layer-window="true"]');
  await expect(layer).toHaveCount(1);
  await expect(layer).toBeVisible();
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((item) => item.window) as unknown as WindowLayerView;
  });
}

async function layerInfo(page: Page) {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.window) as unknown as WindowLayerView | undefined;
    if (!layer) return null;
    const el = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${layer.id}"]`);
    return {
      layer,
      activeLayerId: doc.activeLayerId,
      entries: window.__niriDemo.history.entries.length,
      dom: el
        ? {
            className: el.className,
            dataset: { ...el.dataset },
            rect: el.getBoundingClientRect().toJSON(),
            visibility: getComputedStyle(el).visibility,
            display: getComputedStyle(el).display,
            inert: el.hasAttribute("inert"),
            ariaHidden: el.getAttribute("aria-hidden"),
          }
        : null,
    };
  });
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 8,
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 8, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

/** Find a strip point that is not a chip/label/add button so it drags the window. */
async function blankStripPoint(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const layer = document.querySelector<HTMLElement>('.nl-layer[data-layer-window="true"]')!;
    const strip = layer.querySelector<HTMLElement>(".nl-pipe.is-root > .nl-pipe-strip")!;
    const rect = strip.getBoundingClientRect();
    for (let fx = 0.08; fx <= 0.92; fx += 0.04) {
      for (let fy = 0.2; fy <= 0.8; fy += 0.3) {
        const x = rect.left + rect.width * fx;
        const y = rect.top + rect.height * fy;
        const target = document.elementFromPoint(x, y);
        if (!target || !strip.contains(target)) continue;
        if (
          target.closest(
            "button, .nl-pipe-strip-tab, .nl-pipe-strip-label, .nl-pipe-strip-add",
          )
        ) {
          continue;
        }
        return { x, y };
      }
    }
    throw new Error("no blank strip drag point");
  });
}

test("Alt+V creates a built-in window layer with world/size, bottom root strip and no overlay DOM", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator('#actions button[data-action="floating-windows"]')).toHaveCount(0);
  await expect(page.locator(".nl-floating-root, .nl-floating-window")).toHaveCount(0);

  const layer = await floatGraph(page);
  expect(layer.detached).toBeUndefined();
  expect(layer.window).toEqual({ width: expect.any(Number), height: expect.any(Number) });
  expect(layer.window!.width).toBeGreaterThan(100);
  expect(layer.window!.height).toBeGreaterThan(100);
  expect(layer.window!.state).toBeUndefined();
  expect(layer.world).toEqual({ x: expect.any(Number), y: expect.any(Number) });

  const info = await layerInfo(page);
  expect(info).not.toBeNull();
  expect(info!.activeLayerId).toBe(layer.id);
  expect(info!.dom).toMatchObject({
    dataset: expect.objectContaining({
      layerId: layer.id,
      layerWindow: "true",
      windowState: "normal",
    }),
    visibility: "visible",
    display: "block",
    inert: false,
    ariaHidden: "false",
  });
  expect(info!.dom!.className).toContain("is-window");
  // Window frame geometry equals Layer.window (world position + window size).
  const geometryFrame = await page.evaluate((id) => {
    const geo = window.__niriDemo.handle.layout.geometry.layerById.get(id as never)!;
    return geo.frame;
  }, layer.id);
  expect(geometryFrame.width).toBe(layer.window!.width);
  expect(geometryFrame.height).toBe(layer.window!.height);
  expect(geometryFrame.x).toBe(layer.world!.x);
  expect(geometryFrame.y).toBe(layer.world!.y);
  expect(info!.dom!.rect.width).toBeCloseTo(layer.window!.width, 0);
  expect(info!.dom!.rect.height).toBeCloseTo(layer.window!.height, 0);

  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await expect(windowLayer).toHaveAttribute("data-layer-window", "true");
  await expect(windowLayer).toHaveAttribute("data-window-state", "normal");
  await expect(page.locator(".nl-floating-root, .nl-floating-window")).toHaveCount(0);

  // Window layers always mount their root strip, defaulting to bottom.
  const strip = windowLayer.locator(":scope > .nl-layer-track .nl-pipe.is-root > .nl-pipe-strip");
  await expect(strip).toHaveCount(1);
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute("data-strip-position", "bottom");
  await expect(
    strip.locator(".nl-pipe-strip-label"),
  ).toContainText("floating");
  await expect(
    strip.locator('.nl-pipe-strip-tab[data-child-id="graph"]'),
  ).toHaveAttribute("aria-current", "true");
  const stripBox = (await strip.boundingBox())!;
  const layerBox = (await windowLayer.boundingBox())!;
  expect(stripBox.y + stripBox.height).toBeGreaterThan(layerBox.y + layerBox.height * 0.7);
  expect(stripBox.y).toBeGreaterThan(layerBox.y + layerBox.height * 0.5);

  // Window actions live in the pane header; resize handles stay mounted.
  for (const action of ["minimize", "maximize", "dock", "close"]) {
    const button = windowLayer.locator(
      `.pane-window-action[data-window-action="${action}"][data-layer-id="${layer.id}"]`,
    );
    await expect(button).toHaveCount(1);
    await expect(button).toBeVisible();
  }
  await expect(windowLayer.locator(".pane-close-btn")).toHaveCount(1);
  const handles = await page.evaluate((id) => {
    const el = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
    return Array.from(el.querySelectorAll<HTMLElement>("[data-window-resize]")).map((handle) => ({
      direction: handle.dataset.windowResize,
      display: getComputedStyle(handle).display,
    }));
  }, layer.id);
  expect(handles).toEqual([
    { direction: "e", display: "block" },
    { direction: "s", display: "block" },
    { direction: "se", display: "block" },
  ]);
});

test("window root strip stays visible and follows carrier stripPosition", async ({ page }) => {
  await open(page);
  const layer = await floatGraph(page);
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  const rootPipe = windowLayer.locator(".nl-pipe.is-root").first();
  const strip = rootPipe.locator(":scope > .nl-pipe-strip");

  for (const position of ["bottom", "top", "left", "right"] as const) {
    if (position !== "bottom") {
      await page.evaluate(
        ({ rootId, stripPosition }) => {
          const demo = window.__niriDemo;
          demo.history.apply({
            type: "set-pipe-traits",
            pipeId: rootId,
            patches: [{ trait: "stripPosition", value: stripPosition }],
          });
          demo.handle.layout.update(demo.history.doc);
        },
        { rootId: layer.rootId, stripPosition: position },
      );
      await page.waitForTimeout(80);
    }
    await expect(rootPipe).toHaveAttribute("data-strip-position", position);
    await expect(strip).toBeVisible();
    const stripBox = (await strip.boundingBox())!;
    const layerBox = (await windowLayer.boundingBox())!;
    if (position === "bottom") {
      expect(stripBox.y).toBeGreaterThan(layerBox.y + layerBox.height * 0.5);
      expect(stripBox.width).toBeGreaterThan(stripBox.height);
    } else if (position === "top") {
      expect(stripBox.y + stripBox.height).toBeLessThan(layerBox.y + layerBox.height * 0.5);
      expect(stripBox.width).toBeGreaterThan(stripBox.height);
    } else if (position === "left") {
      expect(stripBox.x).toBeLessThan(layerBox.x + layerBox.width * 0.5);
      expect(stripBox.height).toBeGreaterThan(stripBox.width);
    } else {
      expect(stripBox.x).toBeGreaterThan(layerBox.x + layerBox.width * 0.5);
      expect(stripBox.height).toBeGreaterThan(stripBox.width);
    }
  }
});

test("dragging blank root strip moves Layer.world; e/s/se resize one step each with undo/redo", async ({
  page,
}) => {
  await open(page);
  const layer = await floatGraph(page);
  const startWorld = { ...layer.world! };
  const startWindow = { ...layer.window! };
  const entriesStart = (await layerInfo(page))!.entries;
  const beforeBox = (await page
    .locator(`.nl-layer[data-layer-id="${layer.id}"]`)
    .boundingBox())!;

  const point = await blankStripPoint(page);
  await drag(page, point, { x: point.x + 70, y: point.y - 40 });
  await expect
    .poll(async () => (await layerInfo(page))!.layer.world)
    .toEqual({ x: startWorld.x + 70, y: startWorld.y - 40 });
  await expect(page.locator("#status-command")).toContainText(`set-layer-world ${layer.id}`);
  let info = (await layerInfo(page))!;
  expect(info.entries).toBe(entriesStart + 1);
  expect(info.layer.window).toEqual(startWindow);
  expect(info.dom!.rect.x).toBeCloseTo(beforeBox.x + 70, 0);
  expect(info.dom!.rect.y).toBeCloseTo(beforeBox.y - 40, 0);

  // e → width, s → height, se → both; each drag is one history entry.
  const sizes: Array<{ width: number; height: number }> = [];
  const deltas = [
    { dir: "e", dx: 30, dy: 0 },
    { dir: "s", dx: 0, dy: 25 },
    { dir: "se", dx: 30, dy: 25 },
  ] as const;
  for (const { dir, dx, dy } of deltas) {
    const before = (await layerInfo(page))!;
    const handle = page.locator(
      `.nl-layer[data-layer-id="${layer.id}"] [data-window-resize="${dir}"]`,
    );
    const box = (await handle.boundingBox())!;
    await drag(
      page,
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
      { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy },
    );
    await expect
      .poll(async () => (await layerInfo(page))!.layer.window)
      .toEqual({
        width: before.layer.window!.width + dx,
        height: before.layer.window!.height + dy,
      });
    await expect(page.locator("#status-command")).toContainText(`set-layer-window ${layer.id}`);
    const after = (await layerInfo(page))!;
    expect(after.entries).toBe(before.entries + 1);
    expect(after.layer.window!.state).toBeUndefined();
    expect(after.dom!.rect.width).toBeCloseTo(after.layer.window!.width, 0);
    expect(after.dom!.rect.height).toBeCloseTo(after.layer.window!.height, 0);
    sizes.push({ ...after.layer.window! });
  }

  // Each resize is its own undo step; redo reapplies it.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window)
    .toEqual(sizes[1]);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window)
    .toEqual(sizes[0]);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window)
    .toEqual(startWindow);
  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window)
    .toEqual(sizes[0]);
});

test("minimize hides the window DOM, shows the restore dock HUD and restores focus/DOM", async ({
  page,
}) => {
  await open(page);
  const layer = await floatGraph(page);
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await page.evaluate((id) => {
    const content = document.querySelector<HTMLElement>(
      `.nl-layer[data-layer-id="${id}"] .nl-pane[data-pane-id="graph"] .nl-pane-content`,
    )!;
    (window as unknown as { __winContent: Element }).__winContent = content;
    (window as unknown as { __winMarker: Element }).__winMarker =
      content.firstElementChild ?? content;
  }, layer.id);

  await windowLayer
    .locator('.pane-window-action[data-window-action="minimize"]')
    .first()
    .click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window?.state)
    .toBe("minimized");
  let info = (await layerInfo(page))!;
  expect(info.activeLayerId).toBe("workbench");
  expect(info.dom).toMatchObject({
    dataset: expect.objectContaining({
      windowState: "minimized",
      layerMinimized: "true",
    }),
    visibility: "hidden",
    inert: true,
    ariaHidden: "true",
  });
  expect(info.dom!.className).toContain("is-layer-minimized");
  expect(
    await page.evaluate((id) => {
      const content = document.querySelector<HTMLElement>(
        `.nl-layer[data-layer-id="${id}"] .nl-pane[data-pane-id="graph"] .nl-pane-content`,
      );
      const marker = (window as unknown as { __winMarker: Element }).__winMarker;
      return Boolean(content && marker && content.contains(marker));
    }, layer.id),
  ).toBe(true);

  const dock = page.locator("#window-dock");
  await expect(dock).toBeVisible();
  const dockButton = dock.locator(`[data-window-restore="${layer.id}"]`);
  await expect(dockButton).toBeVisible();
  await expect(dockButton).toHaveText(layer.id);
  await expect(dockButton).toHaveAttribute("title", `Restore ${layer.id}`);
  await expect(dockButton).toHaveAttribute("aria-label", `Restore minimized window ${layer.id}`);

  await dockButton.click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window?.state)
    .toBeUndefined();
  info = (await layerInfo(page))!;
  expect(info.activeLayerId).toBe(layer.id);
  expect(info.dom).toMatchObject({
    dataset: expect.objectContaining({ windowState: "normal" }),
    visibility: "visible",
    inert: false,
    ariaHidden: "false",
  });
  expect(info.dom!.className).not.toContain("is-layer-minimized");
  expect(info.dom!.dataset.layerMinimized).toBeUndefined();
  await expect(dock).toBeHidden();
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toHaveClass(/is-active/);
  expect(
    await page.evaluate((id) => {
      const layerEl = document.querySelector(`.nl-layer[data-layer-id="${id}"]`);
      return Boolean(layerEl && document.activeElement && layerEl.contains(document.activeElement));
    }, layer.id),
  ).toBe(true);
});

test("maximize pins the window to the viewport and restores the stored world/size", async ({
  page,
}) => {
  await open(page);
  const layer = await floatGraph(page);
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  const originalWindow = { ...layer.window! };
  const originalWorld = { ...layer.world! };
  const originalBox = (await windowLayer.boundingBox())!;

  const maximizeButton = windowLayer.locator(
    '.pane-window-action[data-window-action="maximize"]',
  );
  await expect(maximizeButton).toHaveAttribute("title", "Maximize");
  await maximizeButton.click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window?.state)
    .toBe("maximized");
  const maximized = await layerInfo(page);
  expect(maximized!.layer.window).toEqual({
    width: originalWindow.width,
    height: originalWindow.height,
    state: "maximized",
  });
  expect(maximized!.layer.world).toEqual(originalWorld);
  await expect(windowLayer).toHaveAttribute("data-window-state", "maximized");
  const layoutBox = (await page.locator("#layout").boundingBox())!;
  const maximizedBox = (await windowLayer.boundingBox())!;
  expect(Math.abs(maximizedBox.x - layoutBox.x)).toBeLessThan(1);
  expect(Math.abs(maximizedBox.y - layoutBox.y)).toBeLessThan(1);
  expect(Math.abs(maximizedBox.width - layoutBox.width)).toBeLessThan(1);
  expect(Math.abs(maximizedBox.height - layoutBox.height)).toBeLessThan(1);
  await expect(maximizeButton).toHaveAttribute("title", "Restore");
  await expect(maximizeButton).toHaveAttribute("aria-label", /Restore /);
  // Resize handles hide while maximized.
  await expect(
    windowLayer.locator('[data-window-resize="se"]'),
  ).toHaveCSS("display", "none");

  await maximizeButton.click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window?.state)
    .toBeUndefined();
  const restored = await layerInfo(page);
  expect(restored!.layer.window).toEqual(originalWindow);
  expect(restored!.layer.world).toEqual(originalWorld);
  const restoredBox = (await windowLayer.boundingBox())!;
  expect(Math.abs(restoredBox.x - originalBox.x)).toBeLessThan(1);
  expect(Math.abs(restoredBox.y - originalBox.y)).toBeLessThan(1);
  expect(Math.abs(restoredBox.width - originalBox.width)).toBeLessThan(1);
  expect(Math.abs(restoredBox.height - originalBox.height)).toBeLessThan(1);
  await expect(maximizeButton).toHaveAttribute("title", "Maximize");
  await expect(windowLayer.locator('[data-window-resize="se"]')).toHaveCSS(
    "display",
    "block",
  );
});

test("dock removes the window layer and restores the branch slot as one undo/redo step", async ({
  page,
}) => {
  await open(page);
  const rootBefore = await page.evaluate(() => ({
    root: [...(window.__niriDemo.doc().nodes.root as { children: string[] }).children],
    pipeGraph: [...(window.__niriDemo.doc().nodes["pipe-graph"] as { children: string[] }).children],
  }));
  const layer = await floatGraph(page);
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { children: string[] }).children),
  ).toEqual(rootBefore.root);
  expect(
    await page.evaluate(
      () => (window.__niriDemo.doc().nodes["pipe-graph"] as { children: string[] }).children,
    ),
  ).toEqual(["symbols"]);

  const entriesBefore = (await layerInfo(page))!.entries;
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await windowLayer
    .locator('.pane-window-action[data-window-action="dock"]')
    .first()
    .click();
  await expect(windowLayer).toHaveCount(0);
  const docked = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      layers: doc.layers.map((item) => item.id),
      activeLayerId: doc.activeLayerId,
      activePaneId: doc.layers.find((item) => item.id === "workbench")?.activePaneId,
      root: [...(doc.nodes.root as { children: string[] }).children],
      pipeGraph: [...(doc.nodes["pipe-graph"] as { children: string[] }).children],
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(docked.layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(docked.activeLayerId).toBe("workbench");
  expect(docked.activePaneId).toBe("graph");
  expect(docked.pipeGraph.sort()).toEqual(["graph", "symbols"]);
  expect(docked.root).toEqual(rootBefore.root);
  expect(docked.entries).toBe(entriesBefore + 1);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();

  // Undo restores the window layer + branch; redo docks it again, both one step.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toHaveCount(1);
  const undone = await layerInfo(page);
  expect(undone!.activeLayerId).toBe(layer.id);
  expect(undone!.layer.window).toEqual(layer.window);
  expect(undone!.layer.world).toEqual(layer.world);
  expect(undone!.entries).toBe(entriesBefore);
  await expect(
    page.locator(`.nl-layer[data-layer-id="${layer.id}"] .nl-pane[data-pane-id="graph"]`),
  ).toBeVisible();
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toHaveCount(0);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );
});

test("close deletes the window layer and its branch as one undo/redo step", async ({ page }) => {
  await open(page);
  const layer = await floatGraph(page);
  const entriesBefore = (await layerInfo(page))!.entries;
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await windowLayer
    .locator('.pane-window-action[data-window-action="close"]')
    .first()
    .click();
  await expect(windowLayer).toHaveCount(0);
  const closed = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      layers: doc.layers.map((item) => item.id),
      activeLayerId: doc.activeLayerId,
      hasGraph: Boolean(doc.nodes.graph),
      pipeGraph: doc.nodes["pipe-graph"]
        ? [...(doc.nodes["pipe-graph"] as { children: string[] }).children]
        : null,
      entries: window.__niriDemo.history.entries.length,
      status: document.querySelector("#status-command")?.textContent ?? "",
    };
  });
  expect(closed.layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(closed.activeLayerId).toBe("workbench");
  expect(closed.hasGraph).toBe(false);
  expect(closed.pipeGraph).toEqual(["symbols"]);
  expect(closed.entries).toBe(entriesBefore + 1);
  expect(closed.status).toContain(`close-window ${layer.id}`);

  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toHaveCount(1);
  const undone = await layerInfo(page);
  expect(undone!.layer.window).toEqual(layer.window);
  expect(undone!.activeLayerId).toBe(layer.id);
  await expect(
    page.locator(`.nl-layer[data-layer-id="${layer.id}"] .nl-pane[data-pane-id="graph"]`),
  ).toBeVisible();
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toHaveCount(0);
  expect(
    await page.evaluate(() => Boolean(window.__niriDemo.doc().nodes.graph)),
  ).toBe(false);
});

test("reload persists window layer world/size/minimized state and legacy floating key stays unused", async ({
  page,
}) => {
  await open(page);
  const layer = await floatGraph(page);
  await page.evaluate((id) => {
    const demo = window.__niriDemo;
    demo.history.applyBatch(
      [
        { type: "set-layer-name", layerId: id, name: "Floating graph" },
        { type: "set-layer-world", layerId: id, world: { x: 123, y: 77 } },
        { type: "set-layer-window", layerId: id, window: { width: 420, height: 310 } },
        { type: "set-layer-window-state", layerId: id, state: "minimized" },
      ],
      "window geometry",
    );
    demo.handle.layout.update(demo.history.doc);
  }, layer.id);
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window?.state)
    .toBe("minimized");
  await page.waitForTimeout(380);

  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  const restored = await layerInfo(page);
  expect(restored).not.toBeNull();
  expect(restored!.layer).toMatchObject({
    id: layer.id,
    name: "Floating graph",
    world: { x: 123, y: 77 },
    window: { width: 420, height: 310, state: "minimized" },
  });
  expect(restored!.dom).toMatchObject({
    dataset: expect.objectContaining({
      layerWindow: "true",
      windowState: "minimized",
      layerMinimized: "true",
      layerWorldX: "123",
      layerWorldY: "77",
    }),
    visibility: "hidden",
    inert: true,
    ariaHidden: "true",
  });
  expect(restored!.entries).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/v0.1.0/floating"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/v0.1.0"))).toBeTruthy();

  const dock = page.locator("#window-dock");
  await expect(dock).toBeVisible();
  await dock.locator(`[data-window-restore="${layer.id}"]`).click();
  await expect
    .poll(async () => (await layerInfo(page))!.layer.window?.state)
    .toBeUndefined();
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toBeVisible();
  const restoredBox = (await page
    .locator(`.nl-layer[data-layer-id="${layer.id}"]`)
    .boundingBox())!;
  expect(restoredBox.width).toBeCloseTo(420, 0);
  expect(restoredBox.height).toBeCloseTo(310, 0);
  expect(restoredBox.x).toBeCloseTo(
    (await page.locator("#layout").boundingBox())!.x + 123,
    0,
  );
  expect(restoredBox.y).toBeCloseTo(
    (await page.locator("#layout").boundingBox())!.y + 77,
    0,
  );
});

test("Alt+middle camera pan moves window layers on the canvas while Layers and window dock HUDs stay put", async ({
  page,
}) => {
  await open(page);
  const first = await floatGraph(page);
  await page.locator(`.nl-layer[data-layer-id="${first.id}"] .pane-window-action[data-window-action="minimize"]`).first().click();
  await expect
    .poll(async () =>
      page.evaluate(
        (id) => window.__niriDemo.doc().layers.find((layer) => layer.id === id)?.window?.state ?? null,
        first.id,
      ),
    )
    .toBe("minimized");
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(2);
  const second = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.filter((layer) => layer.window).at(-1)!;
  });
  await page.keyboard.press("Alt+Shift+L");
  const panel = page.locator("#layers");
  await expect(panel).toBeVisible();
  const dock = page.locator("#window-dock");
  await expect(dock).toBeVisible();
  const activeWindow = page.locator(`.nl-layer[data-layer-id="${second.id}"]`);

  const before = await page.evaluate((id) => {
    const windowEl = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
    const panelEl = document.querySelector<HTMLElement>("#layers")!;
    const dockEl = document.querySelector<HTMLElement>("#window-dock")!;
    const rect = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return {
      window: rect(windowEl),
      panel: rect(panelEl),
      dock: rect(dockEl),
      camera: window.__niriDemo.handle.controls.getCamera(),
      panelParent: panelEl.parentElement?.id ?? null,
      windowInCanvas: Boolean(windowEl.closest(".nl-canvas")),
    };
  }, second.id);
  expect(before.panelParent).toBe("stage");
  expect(before.windowInCanvas).toBe(true);

  const from = { x: 900, y: 690 };
  await page.keyboard.down("Alt");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(from.x + 60, from.y - 50, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");

  await expect
    .poll(async () => page.evaluate(() => window.__niriDemo.handle.controls.getCamera()))
    .toEqual({ x: before.camera.x - 60, y: before.camera.y + 50 });
  const after = await page.evaluate((id) => {
    const windowEl = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
    const panelEl = document.querySelector<HTMLElement>("#layers")!;
    const dockEl = document.querySelector<HTMLElement>("#window-dock")!;
    const rect = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return {
      window: rect(windowEl),
      panel: rect(panelEl),
      dock: rect(dockEl),
      sceneWindowRect: windowEl.getBoundingClientRect().toJSON(),
    };
  }, second.id);
  expect(after.window.x).toBeCloseTo(before.window.x + 60, 0);
  expect(after.window.y).toBeCloseTo(before.window.y - 50, 0);
  expect(after.window.width).toBeCloseTo(before.window.width, 0);
  expect(after.window.height).toBeCloseTo(before.window.height, 0);
  expect(after.panel).toEqual(before.panel);
  expect(after.dock).toEqual(before.dock);
  await expect(activeWindow).toBeVisible();
});
