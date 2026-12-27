import { expect, test, type Browser, type Page } from "@playwright/test";
import { clearLayout } from "./helpers.ts";

import { ANDROID_CHROME_USER_AGENT } from "./testEnv.ts";
/**
 * New interaction layer:
 * - horizontal root pipe always has a tab bar (settings tab + child tabs);
 * - pipeName is a pinned settings tab (click opens settings panel, not closable);
 * - settings panel offers batch close operations;
 * - wheel over pipeName cycles child tabs;
 * - dragging pipeName moves the whole pipe;
 * - middle mouse button closes a child tab;
 * - double-click pane/pipe title = web fullscreen; root pipe label = native fullscreen;
 * - 3-finger touch scrolls the root pipe;
 * - long-press splitter only toggles flow on release without movement (covered in edges.spec).
 */

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(400);
}

const ROOT_STRIP = '.nl-pipe[data-node-id="root"] > .nl-pipe-strip';
const SOURCE_STRIP = '.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-strip';

test("horizontal root pipe always shows a tab bar, even with one child", async ({ page }) => {
  await open(page);
  const rootStrip = page.locator(ROOT_STRIP);
  await expect(rootStrip).toBeVisible();
  await expect(rootStrip.locator(".nl-pipe-strip-label")).toHaveAttribute("data-pipe-id", "root");
  expect(await rootStrip.locator(".nl-pipe-strip-tab").count()).toBe(5);

  await clearLayout(page);
  await page.waitForTimeout(160);
  // Empty root still has its settings tab.
  await expect(rootStrip.locator(".nl-pipe-strip-label")).toBeVisible();
  expect(await rootStrip.locator(".nl-pipe-strip-tab").count()).toBe(0);

  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(220);
  const state = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const strip = document.querySelector('.nl-pipe[data-node-id="root"] > .nl-pipe-strip')!;
    return {
      rootChildren: root.children.length,
      chips: strip.querySelectorAll(".nl-pipe-strip-tab").length,
      settings: strip.querySelectorAll(".nl-pipe-strip-label.is-settings-tab").length,
    };
  });
  expect(state).toEqual({ rootChildren: 1, chips: 1, settings: 1 });
});

test("pipeName settings tab: batch close selected / others and add pane", async ({ page }) => {
  await open(page);
  const strip = page.locator(SOURCE_STRIP);
  const label = strip.locator(".nl-pipe-strip-label");
  await label.click();
  const settings = page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await expect(label).toHaveClass(/is-active/);
  await expect(
    settings.locator('.nl-settings-pane[data-settings-panel="tabs"] .nl-pipe-settings-row'),
  ).toHaveCount(3);
  const closeSelected = settings.locator('[data-settings-action="close-selected"]');
  await expect(closeSelected).toBeDisabled();

  // Select diagnostics + imports → Close selected removes both in one action.
  await settings.locator('[data-settings-check="diagnostics"]').check();
  await settings.locator('[data-settings-check="imports"]').check();
  await expect(closeSelected).toBeEnabled();
  await closeSelected.click();
  await page.waitForTimeout(220);
  const afterSelected = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      pipeSource: Boolean(doc.nodes["pipe-source"]),
      rootChildren: [...(doc.nodes.root as { children: string[] }).children],
      hasDiagnostics: Boolean(doc.nodes.diagnostics),
      hasImports: Boolean(doc.nodes.imports),
    };
  });
  // Removing the last two children leaves a singleton source group, which is
  // automatically ungrouped into root (source directly in root).
  expect(afterSelected.pipeSource).toBe(false);
  expect(afterSelected.rootChildren).toContain("source");
  expect(afterSelected.hasDiagnostics).toBe(false);
  expect(afterSelected.hasImports).toBe(false);
  await expect(settings).toHaveCount(0);

  // Reset to the seed to test Close others + Add pane.
  await page.locator('#actions button[data-action="reset"]').click();
  await page.waitForTimeout(320);
  // Focus diagnostics via the settings "Open" button.
  await page.locator(SOURCE_STRIP + " .nl-pipe-strip-label").click();
  await page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-settings [data-settings-focus="diagnostics"]').click();
  await page.waitForTimeout(220);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId;
  })).toBe("diagnostics");

  await page.locator(SOURCE_STRIP + " .nl-pipe-strip-label").click();
  const settings2 = page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-settings');
  // Add pane from the settings panel appends a new child to this pipe.
  const beforeCount = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes["pipe-source"] as { children: string[] }).children.length;
  });
  await settings2.locator('[data-settings-action="add-pane"]').click();
  await page.waitForTimeout(220);
  const added = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
    return {
      count: (doc.nodes["pipe-source"] as { children: string[] }).children.length,
      activePaneId: layer?.activePaneId ?? null,
    };
  });
  expect(added.count).toBe(beforeCount + 1);
  expect(added.activePaneId).toBeTruthy();
  // Close others keeps the newly added active pane; source becomes a singleton
  // group and is automatically ungrouped into root.
  await settings2.locator('[data-settings-action="close-others"]').click();
  await page.waitForTimeout(220);
  expect(await page.evaluate((activeId) => {
    const doc = window.__niriDemo.doc();
    return {
      pipeSource: Boolean(doc.nodes["pipe-source"]),
      hasActive: Boolean(doc.nodes[activeId!]),
      rootChildren: [...(doc.nodes.root as { children: string[] }).children],
    };
  }, added.activePaneId)).toEqual({
    pipeSource: false,
    hasActive: true,
    rootChildren: expect.arrayContaining([added.activePaneId]),
  });
});

test("wheel over pipeName cycles the pipe's tabs", async ({ page }) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-body').click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(120);
  const activePane = () =>
    page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId;
    });
  expect(await activePane()).toBe("source");
  const label = page.locator(SOURCE_STRIP + " .nl-pipe-strip-label");
  const box = (await label.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(160);
  expect(await activePane()).toBe("diagnostics");
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(160);
  expect(await activePane()).toBe("imports");
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(160);
  expect(await activePane()).toBe("diagnostics");
  await expect(page.locator("#status-command")).toContainText("focus-pane diagnostics");
});

test("dragging pipeName moves the whole pipe", async ({ page }) => {
  await open(page);
  const label = page.locator(SOURCE_STRIP + " .nl-pipe-strip-label");
  const lb = (await label.boundingBox())!;
  const target = (await page.locator('.nl-pane[data-pane-id="graph"]').boundingBox())!;
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await page.mouse.down();
  await page.mouse.move(lb.x + lb.width / 2 - 20, lb.y + lb.height / 2 - 20, { steps: 4 });
  await page.waitForTimeout(80);
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
  await page.waitForTimeout(140);
  await expect(page.locator(".nl-root.is-dragging")).toHaveCount(1);
  await page.mouse.up();
  await page.waitForTimeout(260);
  const state = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const graph = doc.nodes["pipe-graph"] as { children: string[] };
    return {
      rootHasSource: root.children.includes("pipe-source"),
      graphChildren: graph.children,
      settings: Boolean(document.querySelector(".nl-pipe[data-node-id='pipe-source'] > .nl-pipe-settings")),
    };
  });
  expect(state.rootHasSource).toBe(false);
  expect(state.graphChildren).toContain("pipe-source");
  // The drag must suppress the click that would open the settings.
  expect(state.settings).toBe(false);
});

test("middle mouse button closes a child tab (never the settings tab)", async ({ page }) => {
  await open(page);
  // Pane tab inside a group.
  await page
    .locator('.nl-pipe[data-node-id="pipe-source"] .nl-pipe-strip-tab[data-child-id="diagnostics"]')
    .click({ button: "middle" });
  await page.waitForTimeout(220);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      exists: Boolean(doc.nodes.diagnostics),
      children: (doc.nodes["pipe-source"] as { children: string[] }).children,
    };
  })).toEqual({ exists: false, children: ["source", "imports"] });

  // Pipe tab inside the root strip.
  await page
    .locator('.nl-pipe[data-node-id="root"] .nl-pipe-strip-tab[data-child-id="pipe-rail"]')
    .click({ button: "middle" });
  await page.waitForTimeout(220);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return { rootHasRail: root.children.includes("pipe-rail"), exists: Boolean(doc.nodes["pipe-rail"]) };
  })).toEqual({ rootHasRail: false, exists: false });

  // Settings tab is pinned / not closable.
  const label = page.locator(SOURCE_STRIP + " .nl-pipe-strip-label");
  await label.click({ button: "middle" });
  await page.waitForTimeout(160);
  expect(await page.evaluate(() => Boolean(window.__niriDemo.doc().nodes["pipe-source"]))).toBe(true);
});

test("double-click pane/pipe title toggles web fullscreen; root pipe requests fullscreen", async ({
  page,
}) => {
  await open(page);
  const rootRect = (await page.locator(".nl-root").boundingBox())!;

  // Pane title → web fullscreen pane, fills the layout root area; other panes hidden.
  const source = page.locator('.nl-pane[data-pane-id="source"]');
  const before = (await source.boundingBox())!;
  await source.locator(".nl-pane-header").dblclick();
  await page.waitForTimeout(220);
  await expect(page.locator(".nl-root")).toHaveClass(/is-fill-active/);
  await expect(source).toHaveClass(/is-fill-target/);
  const fsRect = (await source.boundingBox())!;
  expect(fsRect.x).toBeCloseTo(rootRect.x, 0);
  expect(fsRect.y).toBeCloseTo(rootRect.y, 0);
  expect(fsRect.width).toBeCloseTo(rootRect.width, 0);
  expect(fsRect.height).toBeCloseTo(rootRect.height, 0);
  expect(fsRect.width).toBeGreaterThan(before.width + 50);
  expect(await page.evaluate(() => {
    const other = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    return getComputedStyle(other).visibility;
  })).toBe("hidden");

  // Escape exits web fullscreen.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);
  expect((await source.boundingBox())!.width).toBeCloseTo(before.width, 0);

  // Pipe title (pipeName settings tab) → web fullscreen the whole pipe.
  const pipe = page.locator('.nl-pipe[data-node-id="pipe-source"]');
  await page.locator(SOURCE_STRIP + " .nl-pipe-strip-label").dblclick();
  await page.waitForTimeout(220);
  await expect(pipe).toHaveClass(/is-fill-target/);
  const pipeRect = (await pipe.boundingBox())!;
  expect(pipeRect.x).toBeCloseTo(rootRect.x, 0);
  expect(pipeRect.y).toBeCloseTo(rootRect.y, 0);
  expect(pipeRect.width).toBeCloseTo(rootRect.width, 0);
  expect(pipeRect.height).toBeCloseTo(rootRect.height, 0);
  const scrollPad = await page.evaluate(() => window.__niriDemo.handle.layout.options.scrollPadding);
  const childRect = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  expect(childRect.width).toBeCloseTo(rootRect.width - scrollPad * 2, 0);
  // Double-clicking the title again toggles back.
  await page.locator(SOURCE_STRIP + " .nl-pipe-strip-label").dblclick();
  await page.waitForTimeout(220);
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);

  // Root pipe title → native Fullscreen API request on the layout root.
  await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement & {
      requestFullscreen: () => Promise<void>;
    };
    (window as unknown as { __fsCalls: number }).__fsCalls = 0;
    root.requestFullscreen = () => {
      (window as unknown as { __fsCalls: number }).__fsCalls += 1;
      return Promise.resolve();
    };
  });
  await page.locator(ROOT_STRIP + " .nl-pipe-strip-label").dblclick();
  await page.waitForTimeout(160);
  expect(await page.evaluate(() => (window as unknown as { __fsCalls: number }).__fsCalls)).toBe(1);

  // Global titleDoubleClick property changes what double-clicking a title does:
  // "web" → Web fill; "screen" → Full niri + native Fullscreen API request.
  const sourceHeader = source.locator(".nl-pane-header");
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-title-double-click", mode: "web" });
    demo.handle.layout.update(demo.history.doc);
  });
  await sourceHeader.dblclick();
  await page.waitForTimeout(180);
  await expect(page.locator(".nl-root")).toHaveClass(/is-fill-active/);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-fill-mode", "web");
  await expect(source).toHaveClass(/is-fill-target/);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(160);
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);

  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-title-double-click", mode: "screen" });
    demo.handle.layout.update(demo.history.doc);
  });
  await sourceHeader.dblclick();
  await page.waitForTimeout(180);
  await expect(page.locator(".nl-root")).toHaveClass(/is-fill-active/);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-fill-screen", "true");
  expect(await page.evaluate(() => (window as unknown as { __fsCalls: number }).__fsCalls)).toBe(2);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(160);
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);

  // Resetting to the default "niri" action returns to Full niri.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-title-double-click", mode: "niri" });
    demo.handle.layout.update(demo.history.doc);
  });
  await sourceHeader.dblclick();
  await page.waitForTimeout(180);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-fill-mode", "niri");
  await page.keyboard.press("Escape");
});

test("root tab strip stays fixed while activating an off-screen root branch", async ({ page }) => {
  await open(page);
  const strip = page.locator(ROOT_STRIP);
  const beforeStrip = (await strip.boundingBox())!;
  const scroller = page.locator('.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body');
  const beforeScroll = await scroller.evaluate((node) => node.scrollLeft);

  // Group 5/6 are off-screen to the right; clicking their root chip focuses
  // the branch and scrolls the root body, but the strip must stay put.
  await page
    .locator('.nl-pipe[data-node-id="root"] .nl-pipe-strip-tab[data-child-id="pipe-rail"]')
    .click();
  await page.waitForTimeout(240);
  const afterStrip = (await strip.boundingBox())!;
  expect(afterStrip.x).toBeCloseTo(beforeStrip.x, 0);
  expect(afterStrip.y).toBeCloseTo(beforeStrip.y, 0);
  expect(afterStrip.width).toBeCloseTo(beforeStrip.width, 0);
  expect(afterStrip.height).toBeCloseTo(beforeStrip.height, 0);
  expect(await scroller.evaluate((node) => node.scrollLeft)).toBeGreaterThan(beforeScroll + 100);
});

test("clicking a partially visible pane does not move its parent pipe camera", async ({ page }) => {
  await open(page);
  const scroller = page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body');
  if (await scroller.count() === 0) throw new Error("missing pipe-source scroller");
  // Make the vertical group scrollable and park it at a mid offset.
  await page.evaluate(() => {
    const el = document.querySelector('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body') as HTMLElement;
    el.scrollTop = 80;
  });
  await page.waitForTimeout(120);
  const start = await scroller.evaluate((node) => ({
    top: node.scrollTop,
    max: node.scrollHeight - node.clientHeight,
  }));
  expect(start.top).toBe(80);

  // Attach a click counter inside the pane content DOM (event must pass through).
  await page.evaluate(() => {
    const slot = document.querySelector('.nl-pane[data-pane-id="source"] .nl-pane-content') as HTMLElement;
    (window as unknown as { __contentClicks: number }).__contentClicks = 0;
    slot.addEventListener("click", () => {
      (window as unknown as { __contentClicks: number }).__contentClicks += 1;
    });
  });
  const point = await page.evaluate(() => {
    const scrollRect = document
      .querySelector('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body')!
      .getBoundingClientRect();
    const paneRect = document.querySelector('.nl-pane[data-pane-id="source"]')!.getBoundingClientRect();
    const top = Math.max(scrollRect.top, paneRect.top);
    const bottom = Math.min(scrollRect.bottom, paneRect.bottom - 28);
    return {
      x: (Math.max(scrollRect.left, paneRect.left) + Math.min(scrollRect.right, paneRect.right)) / 2,
      y: top + Math.min(40, Math.max(8, (bottom - top) / 2)),
    };
  });
  for (let index = 0; index < 4; index += 1) {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(100);
    expect(await scroller.evaluate((node) => node.scrollTop)).toBe(80);
  }
  expect(await page.evaluate(() => (window as unknown as { __contentClicks: number }).__contentClicks)).toBe(4);
});

test("three-finger touch scrolls the horizontal root pipe", async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: "http://localhost:4173",
    viewport: { width: 1280, height: 820 },
    hasTouch: true,
    userAgent: ANDROID_CHROME_USER_AGENT,
  });
  await context.addInitScript(() => {
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
  });
  const page = await context.newPage();
  await open(page);
  const client = await context.newCDPSession(page);
  const layerScroll = () =>
    page.evaluate(() => {
      const scroller = document.querySelector(
        '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
      ) as HTMLElement;
      return { left: scroller.scrollLeft, max: scroller.scrollWidth - scroller.clientWidth };
    });
  const initial = await layerScroll();
  expect(initial.max).toBeGreaterThan(100);
  expect(initial.left).toBe(0);

  const points = (dx: number) => [
    { x: 700 + dx, y: 360, id: 1, radiusX: 5, radiusY: 5, force: 1 },
    { x: 760 + dx, y: 380, id: 2, radiusX: 5, radiusY: 5, force: 1 },
    { x: 820 + dx, y: 400, id: 3, radiusX: 5, radiusY: 5, force: 1 },
  ];
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(0) });
  await page.waitForTimeout(30);
  for (let step = 1; step <= 4; step += 1) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: points(-step * 30),
    });
    await page.waitForTimeout(25);
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(160);
  const after = await layerScroll();
  // Dragging fingers left scrolls the root content right by about 120px.
  expect(after.left).toBeGreaterThan(80);
  await context.close();
});
