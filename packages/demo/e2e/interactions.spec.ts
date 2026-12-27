import { expect, test, type Page } from "@playwright/test";
import { setPopoutMode } from "./helpers.ts";
import { DESKTOP_CHROME_USER_AGENT } from "./testEnv.ts";

/**
 * v0.1.0 interaction coverage for the DOM adapter + pop-out surfaces: pane drag
 * between pipes (ghost + drop indicator), splitter resize, Escape cancellation,
 * native wheel scrolling, corrupt
 * storage, reload persistence (including detached-layer recovery) and all
 * pop-out surfaces.
 */

const WORKBENCH = '.nl-layer[data-layer-id="workbench"]';
const OVERLAY = '.nl-layer[data-layer-id="overlay"]';

interface Snapshot {
  activeLayerId: string;
  activePane: Record<string, string | null>;
  children: Record<string, string[]>;
  sizes: Record<string, number | "fit" | "fill" | null>;
  detached: Record<string, boolean>;
  layers: string[];
  panes: number;
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const children: Record<string, string[]> = {};
    const sizes: Record<string, number | "fit" | "fill" | null> = {};
    const activePane: Record<string, string | null> = {};
    const detached: Record<string, boolean> = {};
    let panes = 0;
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "pipe") children[node.id] = [...node.children];
      if (node.kind === "pane") panes += 1;
      sizes[node.id] = node.size ?? null;
    }
    for (const layer of doc.layers) {
      activePane[layer.id] = layer.activePaneId;
      detached[layer.id] = layer.detached === true;
    }
    return {
      activeLayerId: doc.activeLayerId,
      activePane,
      children,
      sizes,
      detached,
      layers: doc.layers.map((layer) => layer.id),
      panes,
    };
  });
}

/** Clamp a target to the viewport: `elementFromPoint` ignores off-screen points. */
function inside(page: Page, box: { x: number; y: number; width: number; height: number }): { x: number; y: number } {
  const viewport = page.viewportSize()!;
  return {
    x: Math.min(box.x + box.width / 2, viewport.width - 40),
    y: Math.min(box.y + box.height * 0.55, viewport.height - 80),
  };
}

async function dragBy(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 16, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
}

test("dragging a pane header into another pipe shows ghost + indicator and commits", async ({ page }) => {
  await page.goto("/");
  const header = (await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header').boundingBox())!;
  // Drop on the outer bottom edge of the visible `source` pane (the inner
  // diamond creates a nested pipe; outer X reorders/joins in the current pipe).
  const target = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;

  await dragBy(
    page,
    { x: header.x + header.width / 2, y: header.y + header.height / 2 },
    { x: target.x + target.width / 2, y: target.y + target.height - 8 },
  );

  await expect(page.locator(".nl-drag-ghost")).toHaveCount(1);
  await expect(page.locator("#layout")).toHaveClass(/is-dragging/);
  // Reorder/join uses the existing pipe edge insertion line, no pane overlay/hint.
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveCount(0);
  await expect(page.locator('.nl-drop-indicator[data-axis="y"]')).toHaveCount(1);
  await expect(page.locator(".nl-drop-hint")).toHaveCount(0);
  await expect(page.locator(".nl-pipe.is-drop-target")).toHaveCount(1);

  await page.mouse.up();
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator("#layout")).not.toHaveClass(/is-dragging/);

  await expect
    .poll(async () => (await snapshot(page)).children["pipe-source"])
    .toContain("symbols");
  const moved = await snapshot(page);
  // The two-pane pipe-graph was ungrouped: surviving `graph` is a direct root pane.
  expect(moved.children["pipe-graph"]).toBeUndefined();
  expect(moved.children.root).toContain("graph");
  expect(moved.children["pipe-source"]).toContain("source");
  await expect(page.locator("#status-command")).toContainText("move-pane");

  // One undo step per gesture.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-graph"])
    .toEqual(["graph", "symbols"]);
});

test("dragging the root splitter resizes the pipe and commits one resize-node", async ({ page }) => {
  await page.goto("/");
  const pipe = page.locator('.nl-pipe[data-node-id="pipe-graph"]');
  const before = (await pipe.boundingBox())!.width;
  const splitter = (await page.locator('.nl-splitter[data-node-id="pipe-graph"]:not(.nl-splitter-cross)').boundingBox())!;

  const x = splitter.x + splitter.width / 2;
  const y = splitter.y + splitter.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 130, y, { steps: 10 });
  await page.mouse.up();

  // Pipes animate their size; poll instead of reading the box right away.
  await expect
    .poll(async () => (await pipe.boundingBox())?.width ?? 0)
    .toBeGreaterThan(before + 100);
  await expect(page.locator("#status-command")).toContainText("resize-node");
  const sizes = (await snapshot(page)).sizes;
  const width = sizes["pipe-graph"];
  expect(typeof width).toBe("number");
  expect(width as number).toBeGreaterThan(400);
});

test("Escape cancels a drag without touching the document", async ({ page }) => {
  await page.goto("/");
  const header = (await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pipe[data-node-id="pipe-source"]').boundingBox())!;

  await dragBy(
    page,
    { x: header.x + header.width / 2, y: header.y + header.height / 2 },
    inside(page, target),
  );
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator(".nl-drop-indicator")).toHaveCount(0);
  await expect(page.locator("#layout")).not.toHaveClass(/is-dragging/);
  await page.mouse.up();

  const state = await snapshot(page);
  expect(state.children["pipe-source"]).toEqual(["source", "diagnostics", "imports"]);
  expect(state.children["pipe-graph"]).toEqual(["graph", "symbols"]);
  expect(state.panes).toBe(24);
  await expect(page.locator("#status-command")).not.toContainText("move-pane");
});

test("native wheel scrolling is left untouched", async ({ page }) => {
  await page.goto("/");
  const rootScroller = page.locator(`${WORKBENCH} .nl-pipe.is-root > .nl-pipe-body`);
  const before = await rootScroller.evaluate((node) => node.scrollLeft);

  // Hover the gap between two root branches: the wheel targets the root body.
  const pipe = (await page.locator('.nl-pipe[data-node-id="pipe-source"]').boundingBox())!;
  await page.mouse.move(pipe.x + pipe.width + 5, pipe.y + 200);
  await page.mouse.wheel(600, 0);

  await expect
    .poll(() => rootScroller.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(before + 100);
  // The renderer reports the same offset through the handle (root pipe key).
  const reported = await page.evaluate(() => window.__niriDemo.handle.controls.scrollOffsets()["root"]?.left ?? 0);
  expect(reported).toBeGreaterThan(before + 100);
});

test("wheel over non-interactive background scrolls along the pipe flowAxis", async ({ page }) => {
  await page.goto("/");
  const rootScroller = page.locator(`${WORKBENCH} .nl-pipe.is-root > .nl-pipe-body`);
  await rootScroller.evaluate((node) => {
    node.scrollLeft = 0;
  });
  const pipe = (await page.locator('.nl-pipe[data-node-id="pipe-source"]').boundingBox())!;
  // Vertical wheel delta over the gap between root branches scrolls the
  // horizontal root pipe along its flowAxis instead of doing nothing.
  await page.mouse.move(pipe.x + pipe.width + 5, pipe.y + 200);
  await page.mouse.wheel(0, 500);
  await expect
    .poll(() => rootScroller.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(100);

  // Horizontal wheel delta over a vertical pipe's background scrolls it along
  // its own flowAxis (y), rather than the horizontal root.
  await rootScroller.evaluate((node) => {
    node.scrollLeft = 0;
  });
  const nested = page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body');
  const beforeNested = await nested.evaluate((node) => node.scrollTop);
  const header = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.wheel(120, 0);
  await expect
    .poll(() => nested.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(beforeNested);
});

test("Alt+ArrowLeft at the layout edge is claimed and never navigates browser history", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(200);
  await page.evaluate(() => history.pushState({}, "", "/?alt-probe"));
  const before = page.url();
  const prevented = await page.evaluate(() => {
    const pane = document.querySelector('.nl-pane[data-pane-id="graph"]') as HTMLElement;
    pane.focus();
    const event = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    pane.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await page.locator('.nl-pane[data-pane-id="graph"]').focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await page.waitForTimeout(200);
  expect(page.url()).toBe(before);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-pane-id"))).toBe("graph");
});

test("corrupt storage falls back to the seed layout with a warning chip", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("niri-layout-demo/v0.1.0", "{not json");
  });
  await page.goto("/");
  await expect(page.locator("#chip")).toBeVisible();
  await expect(page.locator("#chip-text")).toContainText(/parse|repair|invalid/i);
  await expect.poll(async () => (await snapshot(page)).panes).toBe(24);
  await expect(page.locator(`${WORKBENCH} .nl-pipe`)).toHaveCount(8);
});

test("the layout persists across reloads and reports no repair warnings", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("Alt+t");
  await expect.poll(async () => (await snapshot(page)).panes).toBe(25);
  await page.waitForTimeout(400); // debounced save (200ms)

  await page.reload();
  await expect.poll(async () => (await snapshot(page)).panes).toBe(25);
  await expect(page.locator("#chip")).toBeHidden();
  await expect(page.locator(`${WORKBENCH} .nl-pane`)).toHaveCount(14);
});

test("a detached layer stored before reload is reattached on boot", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const doc = JSON.parse(window.__niriDemo.serialize());
    const overlay = doc.layers.find((layer: { id: string }) => layer.id === "overlay");
    overlay.detached = true;
    window.localStorage.setItem("niri-layout-demo/v0.1.0", JSON.stringify(doc));
  });
  await page.reload();
  await expect.poll(async () => (await snapshot(page)).detached["overlay"]).toBe(false);
  await expect(page.locator(OVERLAY)).toHaveCount(1);
  await expect(page.locator(`${WORKBENCH} .nl-pane`)).toHaveCount(13);
});

test("pop-out window: targets the active pane/pipe branch, bridges focus, and restores on close", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  // Seed active pane is `graph` inside the two-pane pipe-graph column.
  const before = await snapshot(page);
  expect(before.children.root).toContain("pipe-graph");

  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  const popupErrors: string[] = [];
  popup.on("console", (message) => {
    if (message.type() === "error") popupErrors.push(message.text());
  });
  popup.on("pageerror", (error) => popupErrors.push(String(error)));
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  expect(popup.url()).toContain("popout.html");
  expect(popup.url()).toContain("layer=popout");
  // The popup shows the active branch pipe (graph + symbols), not overlay palette.
  await expect(popup.locator('.nl-pipe[data-node-id="pipe-graph"]')).toHaveCount(1);
  await expect(popup.locator(".nl-pane")).toHaveCount(2);
  await expect(popup.locator('.nl-pane[data-pane-id="palette"]')).toHaveCount(0);
  await expect(popup.locator(".pane-close-btn")).toHaveCount(2);
  expect(
    await popup.evaluate(() => {
      const layer = document.querySelector(".nl-layer")?.getBoundingClientRect();
      return layer ? Math.abs(layer.width - innerWidth) <= 2 && Math.abs(layer.height - innerHeight) <= 2 : false;
    }),
  ).toBe(true);
  expect(popupErrors).toEqual([]);

  // Main hides the detached carrier layer and the active branch leaves workbench.
  await expect.poll(async () => (await snapshot(page)).detached.popout).toBe(true);
  await expect(page.locator('#layout .nl-layer[data-layer-id="popout"]')).toHaveCount(0);
  await expect(page.locator('#layout .nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  await expect(page.locator(OVERLAY)).toHaveCount(1);
  await expect(page.locator("#status-geometry")).toContainText("popout:window");
  // Exported JSON is clean: no runtime carrier layer, branch still in workbench.
  const exported = JSON.parse(
    await page.evaluate(() => window.__niriDemo.serialize()),
  ) as { layers: Array<{ id: string }>; nodes: Record<string, { kind: string; children?: string[] }> };
  expect(exported.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
  ]);
  expect(exported.nodes.root!.children).toContain("pipe-graph");

  // Interacting in the popup bridges commands back to the main document.
  await popup.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').click({ position: { x: 20, y: 20 } });
  await expect.poll(async () => (await snapshot(page)).activePane.popout).toBe("symbols");
  await expect(page.locator("#status-command")).toContainText("focus-pane");
  expect((await snapshot(page)).activeLayerId).toBe("workbench");

  // Closing restores the branch to its original slot/active pane and removes the carrier.
  await popup.close();
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  await expect.poll(async () => (await snapshot(page)).children.root).toEqual(before.children.root);
  expect((await snapshot(page)).activePane.workbench).toBe("graph");
  expect((await snapshot(page)).activeLayerId).toBe("workbench");
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toHaveCount(1);
  await expect(page.locator('#layout .nl-layer[data-layer-id="popout"]')).toHaveCount(0);
  await expect(page.locator("#status-geometry")).toContainText("surface none");
});

test("pop-out page follows doc.ui theme and density changes live", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await expect(popup.locator("html")).toHaveAttribute("data-theme", "day");
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-theme", "day");

  const theme = page.locator('#actions button[data-action="theme"]');
  await theme.click(); // auto -> day
  await theme.click(); // day -> night
  await theme.click(); // night -> warm
  await page.locator('#actions button[data-action="density"]').click(); // auto -> compact
  await expect(popup.locator("html")).toHaveAttribute("data-theme", "warm");
  await expect(popup.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-theme", "warm");
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-density", "compact");
  await popup.close();
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
});

test("pop-out keeps doc globals, creates panes from the inherited trait in one batch, and restores", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.applyBatch([
      { type: "set-resize-mode", mode: "split" },
      { type: "set-title-double-click", mode: "web" },
      { type: "set-pipe-traits", pipeId: "root", patches: [{ trait: "newPaneType", value: "shell" }] },
    ]);
    demo.handle.layout.update(demo.history.doc);
  });
  const beforeRoot = await snapshot(page);
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await expect(popup.locator(".nl-pane")).toHaveCount(2);

  // Document-global fields survive the layer slice: splitter mode + title action.
  await expect(
    popup.locator('.nl-pipe[data-node-id="pipe-graph"] .nl-splitter').first(),
  ).toHaveAttribute("data-resize-mode", "split");
  await popup.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header').dblclick();
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-fill-mode", "web");
  await popup.keyboard.press("Escape");
  await expect(popup.locator(".nl-root")).not.toHaveClass(/is-fill-active/);

  // Pop-out creation uses the shared insertion primitive and posts one atomic
  // batch (insert + focus), so undo history gains exactly one entry. This also
  // catches the old makePane(taken=false-loop) hang.
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await popup.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-add').click();
  await expect(popup.locator(".nl-pane")).toHaveCount(3);
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-graph"]?.length ?? 0)
    .toBe(3);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore + 1);
  const addedPaneType = await page.evaluate(() => {
    const doc = window.__niriDemo.doc() as {
      nodes: Record<string, { kind: string; paneType?: string; children?: string[] }>;
    };
    const pipeGraph = doc.nodes["pipe-graph"];
    const added = pipeGraph?.children?.find((id) => id !== "graph" && id !== "symbols");
    return added ? doc.nodes[added]?.paneType : null;
  });
  expect(addedPaneType).toBe("shell");

  await popup.close();
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  await expect.poll(async () => (await snapshot(page)).children.root).toEqual(beforeRoot.children.root);
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).resizeMode),
  ).toBe("split");
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).titleDoubleClick),
  ).toBe("web");
});

test("pop-out tab: same active branch bridge and restore", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  const before = await snapshot(page);
  await setPopoutMode(page, "tab");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  expect(popup.url()).toContain("popout.html");
  expect(popup.url()).toContain("layer=popout");
  await expect(popup.locator(".nl-pane")).toHaveCount(2);

  await expect.poll(async () => (await snapshot(page)).detached.popout).toBe(true);
  await expect(page.locator('#layout .nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  await expect(page.locator("#status-geometry")).toContainText("popout:tab");

  await popup.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').click({ position: { x: 20, y: 20 } });
  await expect.poll(async () => (await snapshot(page)).activePane.popout).toBe("symbols");
  expect((await snapshot(page)).activeLayerId).toBe("workbench");

  await popup.close();
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  await expect.poll(async () => (await snapshot(page)).children.root).toEqual(before.children.root);
  expect((await snapshot(page)).activePane.workbench).toBe("graph");
  await expect(page.locator("#status-geometry")).toContainText("surface none");
});

test("dragging a pane outside in auto mode prefers a new tab on mobile and PiP on desktop", async ({
  page,
  browser,
}) => {
  // Default project UA is Android Chrome (mobile) → auto resolves to a new tab.
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);

  const mobileHeader = (await page
    .locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header')
    .boundingBox())!;
  const mobileViewport = page.viewportSize()!;
  await page.mouse.move(mobileHeader.x + 24, mobileHeader.y + mobileHeader.height / 2);
  await page.mouse.down();
  await page.mouse.move(mobileHeader.x + 40, mobileHeader.y + 12, { steps: 3 });
  await page.mouse.move(mobileViewport.width / 2, 18, { steps: 12 });
  await expect(page.locator(".nl-drag-ghost.is-detach")).toHaveCount(1);
  const mobileHint = page.locator(".nl-root .nl-popout-hint");
  await expect(mobileHint).toBeVisible();
  await expect(mobileHint).toHaveAttribute("data-drop-kind", "popout");
  await expect(mobileHint).toHaveAttribute("data-popout", "tab");
  await expect(mobileHint).toContainText("Release to pop out");
  await expect(mobileHint).toContainText("new tab");
  const [tabPage] = await Promise.all([page.context().waitForEvent("page"), page.mouse.up()]);
  await expect(mobileHint).toHaveCount(0);
  await expect(page.locator("#status-geometry")).toContainText("popout:tab");
  await tabPage.waitForSelector('.nl-pane[data-pane-id="symbols"]');
  await tabPage.close();
  await expect.poll(async () => (await snapshot(page)).detached.popout ?? false).toBe(false);
  await expect(page.locator('#layout .nl-pane[data-pane-id="symbols"]')).toHaveCount(1);

  // Desktop Chrome → auto prefers Document Picture-in-Picture.
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: DESKTOP_CHROME_USER_AGENT,
  });
  try {
    const desktopPage = await desktopContext.newPage();
    await desktopPage.goto("/");
    await expect(desktopPage.locator(".nl-pane").first()).toBeVisible();
    await desktopPage.waitForTimeout(220);
    const supported = await desktopPage.evaluate(() => "documentPictureInPicture" in window);
    test.skip(!supported, "Document Picture-in-Picture is not available in this browser");
    // Use pointer backend so mouse.move drives the drag-out path cleanly.
    await desktopPage.evaluate(() => window.__niriDemo.setDragBackend("pointer"));
    await expect(desktopPage.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    // Dismiss the info chip before measuring the header: its timed auto-hide
    // shifts the stage and would move the drag start point mid-gesture.
    if (await desktopPage.locator("#chip-dismiss").isVisible()) {
      await desktopPage.locator("#chip-dismiss").click();
    }
    await expect(desktopPage.locator("#chip")).toBeHidden();
    const headerLocator = desktopPage.locator(
      '.nl-pane[data-pane-id="symbols"] .nl-pane-header',
    );
    await headerLocator.hover();
    const header = (await headerLocator.boundingBox())!;
    const viewport = desktopPage.viewportSize()!;
    await desktopPage.mouse.move(header.x + 24, header.y + header.height / 2);
    await desktopPage.mouse.down();
    await desktopPage.mouse.move(header.x + 40, header.y + 12, { steps: 3 });
    await desktopPage.mouse.move(viewport.width / 2, 18, { steps: 12 });
    await expect(desktopPage.locator(".nl-drag-ghost.is-detach")).toHaveCount(1);
    const popoutHint = desktopPage.locator(".nl-root .nl-popout-hint");
    await expect(popoutHint).toBeVisible();
    await expect(popoutHint).toHaveAttribute("data-drop-kind", "popout");
    await expect(popoutHint).toHaveAttribute("data-popout", "pip");
    await expect(popoutHint).toContainText("Release to pop out");
    await expect(popoutHint).toContainText("Picture-in-Picture");
    await desktopPage.mouse.up();
    await expect(popoutHint).toHaveCount(0);
    await expect(desktopPage.locator("#status-geometry")).toContainText("popout:pip");
    await expect.poll(async () => (await snapshot(desktopPage)).detached.popout).toBe(true);
    await expect(desktopPage.locator('#layout .nl-pane[data-pane-id="symbols"]')).toHaveCount(0);
    await expect
      .poll(() =>
        desktopPage.evaluate(() => {
          const pip = (
            window as unknown as { documentPictureInPicture?: { window?: Window | null } }
          ).documentPictureInPicture?.window;
          return pip?.document.querySelectorAll('.nl-pane[data-pane-id="symbols"]').length ?? 0;
        }),
      )
      .toBeGreaterThan(0);
    await desktopPage.evaluate(() => {
      (window as unknown as { documentPictureInPicture?: { window?: Window | null } })
        .documentPictureInPicture?.window?.close();
    });
    await expect.poll(async () => (await snapshot(desktopPage)).detached.popout ?? false).toBe(false);
    await expect(desktopPage.locator('#layout .nl-pane[data-pane-id="symbols"]')).toHaveCount(1);
  } finally {
    await desktopContext.close();
  }
});

test("pop-out PiP: detaches the active branch and mounts it in the PiP document", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  const before = await snapshot(page);
  const supported = await page.evaluate(() => "documentPictureInPicture" in window);
  test.skip(!supported, "Document Picture-in-Picture is not available in this browser");

  await setPopoutMode(page, "pip");
  await page.locator('#actions button[data-action="popout"]').click();
  await expect.poll(async () => (await snapshot(page)).detached.popout).toBe(true);
  await expect(page.locator("#status-geometry")).toContainText("popout:pip");
  await expect(page.locator('#layout .nl-pane[data-pane-id="graph"]')).toHaveCount(0);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const pip = (window as unknown as { documentPictureInPicture?: { window?: Window | null } })
          .documentPictureInPicture?.window;
        return pip?.document.querySelectorAll('.nl-pane[data-pane-id="graph"]').length ?? 0;
      }),
    )
    .toBeGreaterThan(0);
  expect(
    await page.evaluate(() => {
      const pip = (window as unknown as { documentPictureInPicture?: { window?: Window | null } })
        .documentPictureInPicture?.window;
      return pip?.document.querySelectorAll(".nl-pane").length ?? 0;
    }),
  ).toBe(2);

  await page.evaluate(() => {
    (window as unknown as { documentPictureInPicture?: { window?: Window | null } })
      .documentPictureInPicture?.window?.close();
  });
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  await expect.poll(async () => (await snapshot(page)).children.root).toEqual(before.children.root);
  expect((await snapshot(page)).activePane.workbench).toBe("graph");
  await expect(page.locator('#layout .nl-pane[data-pane-id="graph"]')).toHaveCount(1);
});

test("pop-out follows a direct pane branch (empty layout -> shell)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  // Clear to an empty root, then click blank layout to create the vertical
  // shell pipe; pop out its active pane/pipe branch from the root.
  const root = page.locator('.nl-layer.is-active .nl-pipe.is-root').first();
  const label = root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label");
  await label.click();
  await root.locator('[data-settings-action="close-all"]').click();
  await page.waitForTimeout(120);
  if ((await root.locator(":scope > .nl-pipe-settings").count()) > 0) await label.click();
  await page.locator("#layout").click({ position: { x: 500, y: 300 } });
  await expect(page.locator(".nl-pane[data-pane-id^='shell-']")).toBeVisible();
  await page.waitForTimeout(380);
  const shellPipe = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const rootNode = doc.nodes.root as { children: string[] };
    return rootNode.children[0]!;
  });

  // Window pop-out of the shell branch closes cleanly even when the only
  // root branch is detached (empty workbench while open).
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector(".nl-shell");
  await expect(popup.locator(".nl-pane")).toHaveCount(1);
  await expect(popup.locator(".nl-pane-header .nl-shell-bar")).toHaveCount(1);
  await expect.poll(async () => (await snapshot(page)).children.root).toEqual([]);
  await popup.close();
  await expect.poll(async () => (await snapshot(page)).children.root).toEqual([shellPipe]);
  await expect(page.locator("#layout .nl-shell-bar")).toHaveCount(1);
  // Temporary size:"fill" is cleared back to the original implicit size token.
  expect(await page.evaluate((id) => {
    const node = window.__niriDemo.doc().nodes[id] as { size?: unknown } | undefined;
    return node?.size ?? null;
  }, shellPipe)).toBeNull();
});

test("pop-out close/ungroup falls back to parent DOM and restores surviving nodes cleanly", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);

  // Pop out pipe-graph (graph + symbols), then close the active pane inside.
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await popup.locator('.nl-pane[data-pane-id="graph"] .pane-close-btn').click();
  // Closing graph leaves symbols as a singleton promoted to the carrier parent
  // root DOM (pipe-graph disappears), and the popup follows it seamlessly.
  await expect(popup.locator('.nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  await expect(popup.locator('.nl-pane[data-pane-id="symbols"]')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).activePane.popout).toBe("symbols");
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc() as {
      nodes: Record<string, { kind: string; children?: string[] }>;
    };
    const carrier = doc.nodes["popout-root"];
    return {
      pipeGraph: Boolean(doc.nodes["pipe-graph"]),
      carrierChildren: carrier?.kind === "pipe" ? carrier.children : null,
    };
  })).toEqual({ pipeGraph: false, carrierChildren: ["symbols"] });

  await popup.close();
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  const restored = await page.evaluate(() => {
    const doc = window.__niriDemo.doc() as {
      layers: Array<{ id: string }>;
      nodes: Record<string, { kind: string; children?: string[] }>;
    };
    const root = doc.nodes.root as { children: string[] };
    return {
      layers: doc.layers.map((layer) => layer.id),
      rootChildren: [...root.children],
      pipeGraph: Boolean(doc.nodes["pipe-graph"]),
      symbolsParent: Object.entries(doc.nodes).find(([_id, node]) =>
        node.kind === "pipe" && node.children?.includes("symbols"),
      )?.[0],
    };
  });
  expect(restored.layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(restored.pipeGraph).toBe(false);
  expect(restored.rootChildren[0]).toBe("symbols");
  expect(restored.symbolsParent).toBe("root");
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="symbols"]'),
  ).toHaveCount(1);
  await expect(page.locator("#status-geometry")).toContainText("surface none");

  // Ungrouping the group inside a fresh popup promotes its panes to the
  // popup parent root; closing restores both survivors to the source root.
  await page.locator('#actions button[data-action="reset"]').click();
  await page.waitForTimeout(280);
  await setPopoutMode(page, "window");
  const [popup2] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup2.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await popup2.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label').click();
  const popupSettings = popup2.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings');
  await expect(popupSettings).toBeVisible();
  await popupSettings.locator('[data-settings-action="dissolve"]').click();
  await popup2.waitForTimeout(220);
  await expect(popup2.locator('.nl-pipe[data-node-id="pipe-graph"]')).toHaveCount(0);
  await expect(popup2.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();
  await expect(popup2.locator('.nl-pane[data-pane-id="symbols"]')).toBeVisible();
  await popup2.close();
  await expect.poll(async () => (await snapshot(page)).layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  const restored2 = await page.evaluate(() => {
    const doc = window.__niriDemo.doc() as {
      nodes: Record<string, { kind: string; children?: string[]; size?: unknown }>;
    };
    const root = doc.nodes.root as { children: string[] };
    return {
      rootChildren: [...root.children],
      pipeGraph: Boolean(doc.nodes["pipe-graph"]),
      graphSize: doc.nodes.graph?.size,
      symbolsSize: doc.nodes.symbols?.size,
    };
  });
  expect(restored2.pipeGraph).toBe(false);
  expect(restored2.rootChildren.slice(0, 2)).toEqual(["graph", "symbols"]);
  expect(restored2.graphSize).toBe(360);
  expect(restored2.symbolsSize).toBe(360);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toHaveCount(1);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="symbols"]')).toHaveCount(1);
});

async function dragOutside(page: Page, paneId: string): Promise<void> {
  const header = (await page.locator(`.nl-pane[data-pane-id="${paneId}"] .nl-pane-header`).boundingBox())!;
  const viewport = page.viewportSize()!;
  await page.mouse.move(header.x + 24, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 40, header.y + 12, { steps: 3 });
  await page.mouse.move(viewport.width / 2, 18, { steps: 12 });
  await expect(page.locator(".nl-popout-hint")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".nl-popout-hint")).toHaveCount(0);
}

test("drag-out PiP treats a pending async request as handled and mounts after delayed resolve", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  const supported = await page.evaluate(() => "documentPictureInPicture" in window);
  test.skip(!supported, "Document Picture-in-Picture is not available in this browser");
  await setPopoutMode(page, "pip");
  await page.evaluate(() => {
    const holder = window as unknown as {
      documentPictureInPicture: {
        requestWindow(opts: { width: number; height: number }): Promise<Window>;
      };
    };
    const builder = holder.documentPictureInPicture;
    const original = builder.requestWindow.bind(builder);
    Object.defineProperty(builder, "requestWindow", {
      configurable: true,
      value: (opts: { width: number; height: number }) => {
        const pending = original(opts);
        return new Promise<Window>((resolve, reject) => {
          window.setTimeout(() => pending.then(resolve, reject), 1000);
        });
      },
    });
  });
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await dragOutside(page, "symbols");

  // While requestWindow is still pending there is exactly one pop-out step; the
  // drag fallback must not wrap/detach the branch a second time.
  await page.waitForTimeout(60);
  const pending = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const carrier = doc.layers.find((layer) => layer.id === "popout");
    const carrierRoot = carrier
      ? (doc.nodes[carrier.rootId] as { kind: "pipe"; children: string[] })
      : null;
    const graph = doc.nodes["pipe-graph"] as { kind: "pipe"; children: string[] };
    return {
      rootChildren: [...(doc.nodes.root as { kind: "pipe"; children: string[] }).children],
      carrierChildren: carrierRoot ? [...carrierRoot.children] : [],
      graphChildren: [...graph.children],
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(pending.rootChildren).not.toContain("pipe-graph");
  expect(pending.carrierChildren).toEqual(["pipe-graph"]);
  expect(pending.graphChildren).toEqual(["graph", "symbols"]);
  expect(pending.entries).toBe(entriesBefore + 1);

  await expect.poll(async () => (await snapshot(page)).detached.popout).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const pip = (
          window as unknown as {
            documentPictureInPicture?: { window?: Window | null };
          }
        ).documentPictureInPicture?.window;
        return pip?.document.querySelectorAll('.nl-pane[data-pane-id="symbols"]').length ?? 0;
      }),
    )
    .toBeGreaterThan(0);
  const resolved = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const carrier = doc.layers.find((layer) => layer.id === "popout");
    const carrierRoot = carrier
      ? (doc.nodes[carrier.rootId] as { kind: "pipe"; children: string[] })
      : null;
    const graph = doc.nodes["pipe-graph"] as { kind: "pipe"; children: string[] };
    return {
      carrierChildren: carrierRoot ? [...carrierRoot.children] : [],
      graphChildren: [...graph.children],
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(resolved.carrierChildren).toEqual(["pipe-graph"]);
  expect(resolved.graphChildren).toEqual(["graph", "symbols"]);
  expect(resolved.entries).toBe(entriesBefore + 2);

  await page.evaluate(() => {
    (
      window as unknown as { documentPictureInPicture?: { window?: Window | null } }
    ).documentPictureInPicture?.window?.close();
  });
  await expect.poll(async () => (await snapshot(page)).detached.popout ?? false).toBe(false);
  await expect(page.locator('#layout .nl-pane[data-pane-id="symbols"]')).toHaveCount(1);
});

test("drag-out PiP rolls back a rejected async request without carrier or history residue", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  await setPopoutMode(page, "pip");
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: {
        requestWindow: () =>
          new Promise<Window>((_resolve, reject) => {
            window.setTimeout(() => reject(new Error("denied")), 160);
          }),
      },
    });
  });
  const before = await snapshot(page);
  const beforeLayout = await page.evaluate(() => window.__niriDemo.layoutJson());
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);

  await dragOutside(page, "graph");
  // Rejection restores the branch, prior active pane, surface map and history.
  await expect.poll(() => page.evaluate(() => window.__niriDemo.doc().layers.some((l) => l.id === "popout"))).toBe(false);
  expect(await snapshot(page)).toEqual(before);
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(beforeLayout);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.futureEntries.length)).toBe(0);
  await expect(page.locator('#layout .nl-pane[data-pane-id="graph"]')).toHaveCount(1);
  await expect(page.locator('#layout .nl-pane[data-pane-id="symbols"]')).toHaveCount(1);
  await expect(page.locator("#status-geometry")).toContainText("surface none");
  await expect(page.locator("#status-command")).toContainText("rejected");
});

test("drag-out falls back to in-layout detach when Document PiP is unavailable", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  await setPopoutMode(page, "pip");
  await page.evaluate(() => {
    Object.defineProperty(window, "documentPictureInPicture", {
      configurable: true,
      value: undefined,
    });
  });
  await dragOutside(page, "graph");
  await expect.poll(async () => (await snapshot(page)).activeLayerId).toBe("workbench");
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const graphParent = Object.entries(doc.nodes).find(([_id, node]) =>
      node.kind === "pipe" && node.children.includes("graph"),
    )?.[0];
    return {
      layers: doc.layers.map((layer) => layer.id),
      graphParent,
      hasGraph: Boolean(doc.nodes.graph),
      hasSymbols: Boolean(doc.nodes.symbols),
    };
  });
  expect(after.layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(after.hasGraph).toBe(true);
  expect(after.hasSymbols).toBe(true);
  expect(after.graphParent).toBeTruthy();
  expect(after.graphParent).not.toBe("pipe-graph");
  await expect(page.locator('#layout .nl-pane[data-pane-id="graph"]')).toHaveCount(1);
  await expect(page.locator("#status-geometry")).toContainText("surface none");
});

/**
 * Pointer drag out of a pop-out surface posts a dock request to the main
 * window (the single source of truth). Because Pointer Events cannot see a
 * cross-window drop target, leaving the pop-out root restores the existing
 * node into the main layout instead of detaching/wrapping inside the popup.
 */
async function dragPopupLabelOutside(popup: Page, selector: string): Promise<void> {
  const label = (await popup.locator(selector).boundingBox())!;
  await popup.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
  await popup.mouse.down();
  await popup.mouse.move(label.x + label.width / 2 + 20, label.y + label.height / 2 + 12, {
    steps: 4,
  });
  await popup.mouse.move(-60, -60, { steps: 10 });
  await expect(popup.locator(".nl-popout-hint")).toHaveCount(1);
  await expect(popup.locator(".nl-root")).toHaveClass(/is-detaching-popout/);
  await popup.mouse.up();
}

test("pointer drag-out of a window pop-out restores the top branch to its original slot and auto-closes", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  await setPopoutMode(page, "window");
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "focus-pane", paneId: "graph" });
    demo.history.apply({
      type: "resize-nodes",
      sizes: [{ nodeId: "pipe-graph", crossSize: 320 }],
    });
    demo.handle.layout.update(demo.history.doc);
  });
  const beforePopoutIds = await page.evaluate(() =>
    Object.keys(window.__niriDemo.doc().nodes).sort(),
  );
  const beforePopoutRoot = await page.evaluate(() => {
    const root = window.__niriDemo.doc().nodes.root;
    return root && root.kind === "pipe" ? [...root.children] : [];
  });
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  const beforeDrop = await page.evaluate(() => ({
    doc: JSON.stringify(window.__niriDemo.doc()),
    entries: window.__niriDemo.history.entries.length,
  }));

  await dragPopupLabelOutside(
    popup,
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root;
    const pipe = doc.nodes["pipe-graph"];
    const workbench = doc.layers.find((layer) => layer.id === "workbench");
    return {
      doc: JSON.stringify(doc),
      rootChildren: root && root.kind === "pipe" ? [...root.children] : [],
      pipe:
        pipe && pipe.kind === "pipe"
          ? { size: pipe.size, crossSize: pipe.crossSize, children: [...pipe.children] }
          : null,
      layers: doc.layers.map((layer) => layer.id),
      nodeIds: Object.keys(doc.nodes).sort(),
      imports: Object.keys(doc.nodes).filter((id) => id.startsWith("import-")),
      activeLayerId: doc.activeLayerId,
      activePane: workbench?.activePaneId,
      entries: window.__niriDemo.history.entries.length,
      status: document.querySelector("#status-command")?.textContent ?? "",
    };
  });
  expect(after.rootChildren).toEqual(beforePopoutRoot);
  expect(after.pipe).toEqual({ size: 360, crossSize: 320, children: ["graph", "symbols"] });
  expect(after.layers).not.toContain("popout");
  expect(after.nodeIds).toEqual(beforePopoutIds);
  expect(after.imports).toEqual([]);
  expect(after.activeLayerId).toBe("workbench");
  expect(after.activePane).toBe("graph");
  expect(after.entries).toBe(beforeDrop.entries + 1);
  expect(after.status).toContain("move-pipe");

  // The whole move + auto-close is one history step. Undo restores the
  // detached carrier branch (known orphan boundary: the surface record/window
  // is not recreated), and redo returns to the docked layout.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => page.evaluate(() => JSON.stringify(window.__niriDemo.doc())))
    .toBe(beforeDrop.doc);
  const undoState = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      surface: window.__niriDemo.surface(),
      detached: doc.layers.find((layer) => layer.detached === true)?.id ?? null,
    };
  });
  expect(undoState).toEqual({ surface: "none", detached: "popout" });
  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => page.evaluate(() => JSON.stringify(window.__niriDemo.doc())))
    .toBe(after.doc);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
});

test("pointer drag-out of a nested pop-out pane falls back before the active pane in its nested parent pipe", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');

  // Make a pane inside a nested live pipe active: `notes` is index 1 of
  // pipe-notes (children: timeline, notes).
  const focused = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const ok = demo.history.apply({ type: "focus-pane", paneId: "notes" });
    demo.handle.layout.update(demo.history.doc);
    return ok;
  });
  expect(focused).toBe(true);
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().layers.find((l) => l.id === "workbench")?.activePaneId))
    .toBe("notes");
  const beforeDock = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const notesPipe = doc.nodes["pipe-notes"];
    return notesPipe && notesPipe.kind === "pipe" ? [...notesPipe.children] : [];
  });
  expect(beforeDock).toEqual(["timeline", "notes"]);
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const beforeDrop = await page.evaluate(() =>
    JSON.stringify(window.__niriDemo.doc()),
  );
  const nodeIdsBefore = await page.evaluate(() =>
    Object.keys(window.__niriDemo.doc().nodes).sort(),
  );

  // Nested pane (not the top branch pipe-graph): its parent lives in the
  // detached carrier, so it docks into the active pane's parent pipe directly
  // before that active pane (`notes` at index 1 of pipe-notes).
  await dragPopupLabelOutside(
    popup,
    '.nl-pane[data-pane-id="graph"] .nl-pane-header',
  );
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-notes"])
    .toEqual(["timeline", "graph", "notes"]);
  await expect(popup.isClosed()).toBe(false);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe(
    "popout:window",
  );
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root;
    const notesPipe = doc.nodes["pipe-notes"];
    const carrier = doc.layers.find((layer) => layer.id === "popout");
    const carrierRoot = carrier ? doc.nodes[carrier.rootId] : undefined;
    const graphPipe = doc.nodes["pipe-graph"];
    return {
      rootChildren: root && root.kind === "pipe" ? [...root.children] : [],
      notesChildren: notesPipe && notesPipe.kind === "pipe" ? [...notesPipe.children] : [],
      carrierDetached: carrier?.detached === true,
      carrierChildren:
        carrierRoot && carrierRoot.kind === "pipe" ? [...carrierRoot.children] : [],
      graphPipeChildren:
        graphPipe && graphPipe.kind === "pipe" ? [...graphPipe.children] : null,
      nodeIds: Object.keys(doc.nodes).sort(),
      imports: Object.keys(doc.nodes).filter((id) => id.startsWith("import-")),
      activeLayerId: doc.activeLayerId,
      activePane: doc.layers.find((layer) => layer.id === "workbench")?.activePaneId,
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(after.notesChildren).toEqual(["timeline", "graph", "notes"]);
  expect(after.rootChildren).not.toContain("graph");
  // Moving graph out of the carrier pipe-graph auto-ungroups the emptied
  // two-pane display pipe (core move semantics): symbols is promoted to the
  // carrier root and pipe-graph disappears, with no import-* duplicates.
  expect(after.nodeIds).toEqual(nodeIdsBefore.filter((id) => id !== "pipe-graph"));
  expect(after.imports).toEqual([]);
  expect(after.carrierDetached).toBe(true);
  expect(after.carrierChildren).toEqual(["symbols"]);
  expect(after.graphPipeChildren).toBeNull();
  expect(after.activeLayerId).toBe("workbench");
  expect(after.activePane).toBe("graph");
  expect(after.entries).toBe(entriesBefore + 1);
  await expect(popup.locator('.nl-pane[data-pane-id="symbols"]')).toBeVisible();
  await expect(popup.locator('.nl-pane[data-pane-id="graph"]')).toHaveCount(0);

  // One undo restores the nested pane back inside the carrier branch.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => page.evaluate(() => JSON.stringify(window.__niriDemo.doc())))
    .toBe(beforeDrop);
  await expect(popup.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();
  await popup.close();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
});

test("pointer drag-out falls back to the active live layer when the source layer is hidden", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');

  // Make overlay the active live layer, focus `recent` (index 1 of
  // overlay-root, after palette), and hide the pop-out's source layer.
  const switched = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const ok = demo.history.applyBatch([
      { type: "set-layer-visible", layerId: "overlay", visible: true },
      { type: "focus-layer", layerId: "overlay" },
      { type: "focus-pane", paneId: "recent" },
      { type: "set-layer-visible", layerId: "workbench", visible: false },
    ]);
    demo.handle.layout.update(demo.history.doc);
    return ok;
  });
  expect(switched).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        const workbench = doc.layers.find((layer) => layer.id === "workbench");
        const overlay = doc.layers.find((layer) => layer.id === "overlay");
        return {
          active: doc.activeLayerId,
          workbenchVisible: workbench?.visible,
          activePane: overlay?.activePaneId,
        };
      }),
    )
    .toEqual({ active: "overlay", workbenchVisible: false, activePane: "recent" });

  await dragPopupLabelOutside(
    popup,
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const overlayRoot = doc.nodes["overlay-root"];
    const workbenchRoot = doc.nodes.root;
    return {
      layers: doc.layers.map((layer) => layer.id),
      activeLayerId: doc.activeLayerId,
      overlayChildren:
        overlayRoot && overlayRoot.kind === "pipe" ? [...overlayRoot.children] : [],
      workbenchChildren:
        workbenchRoot && workbenchRoot.kind === "pipe" ? [...workbenchRoot.children] : [],
      activePaneOverlay: doc.layers.find((layer) => layer.id === "overlay")?.activePaneId,
      graphPipe: Boolean(doc.nodes["pipe-graph"]),
    };
  });
  expect(after.layers).not.toContain("popout");
  // Fallback inserts before the active pane `recent` (index 1), not at 0.
  expect(after.overlayChildren).toEqual(["palette", "pipe-graph", "recent"]);
  expect(after.workbenchChildren).not.toContain("pipe-graph");
  expect(after.activeLayerId).toBe("overlay");
  expect(after.activePaneOverlay).toBe("graph");
  expect(after.graphPipe).toBe(true);
});

test("pointer drag-out with autoCloseEmpty false keeps the emptied pop-out window open", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  await setPopoutMode(page, "window");
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-pipe-traits",
      pipeId: "pipe-graph",
      patches: [{ trait: "autoCloseEmpty", value: false }],
    });
    demo.handle.layout.update(demo.history.doc);
  });
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);

  await dragPopupLabelOutside(
    popup,
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await expect
    .poll(async () => (await snapshot(page)).children.root)
    .toContain("pipe-graph");
  await expect(popup.locator(".nl-pane")).toHaveCount(0);
  await popup.waitForTimeout(120);
  expect(popup.isClosed()).toBe(false);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe(
    "popout:window",
  );
  const kept = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const carrier = doc.layers.find((layer) => layer.id === "popout");
    const carrierRoot = carrier ? doc.nodes[carrier.rootId] : undefined;
    return {
      carrierDetached: carrier?.detached === true,
      carrierChildren:
        carrierRoot && carrierRoot.kind === "pipe" ? [...carrierRoot.children] : null,
      rootChildren: (doc.nodes.root as { children: string[] }).children,
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(kept.carrierDetached).toBe(true);
  expect(kept.carrierChildren).toEqual([]);
  expect(kept.rootChildren).toContain("pipe-graph");
  expect(kept.entries).toBe(entriesBefore + 1);

  // Closing the empty pop-up removes the carrier and leaves the restored branch.
  await popup.close();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().layers.some((l) => l.id === "popout")))
    .toBe(false);
  expect((await snapshot(page)).children.root).toContain("pipe-graph");
});

test("pointer drag-out of a PiP window docks the branch back through the same-realm request", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  const supported = await page.evaluate(() => "documentPictureInPicture" in window);
  test.skip(!supported, "Document Picture-in-Picture is not available in this browser");
  await setPopoutMode(page, "pip");
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "focus-pane", paneId: "graph" });
    demo.history.apply({
      type: "resize-nodes",
      sizes: [{ nodeId: "pipe-graph", crossSize: 320 }],
    });
    demo.handle.layout.update(demo.history.doc);
  });
  const nodeIdsBefore = await page.evaluate(() =>
    Object.keys(window.__niriDemo.doc().nodes).sort(),
  );
  const beforePopoutRoot = await page.evaluate(() => {
    const root = window.__niriDemo.doc().nodes.root;
    return root && root.kind === "pipe" ? [...root.children] : [];
  });
  await page.locator('#actions button[data-action="popout"]').click();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("popout:pip");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const pip = (
          window as unknown as { documentPictureInPicture?: { window?: Window | null } }
        ).documentPictureInPicture?.window;
        return pip?.document.querySelectorAll('.nl-pipe[data-node-id="pipe-graph"]').length ?? 0;
      }),
    )
    .toBeGreaterThan(0);
  await page.waitForTimeout(160);
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);

  // PiP shares the main realm; synthetic PointerEvents on its pipe label leave
  // the PiP root and hit the same dock request path as real pointer capture.
  const preUp = await page.evaluate(async () => {
    const pip = (
      window as unknown as { documentPictureInPicture: { window: Window } }
    ).documentPictureInPicture.window;
    const pipDoc = pip.document;
    const label = pipDoc.querySelector<HTMLElement>(
      '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
    )!;
    const rect = label.getBoundingClientRect();
    const make = (type: string, x: number, y: number): PointerEvent =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: "mouse",
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: x,
        clientY: y,
      });
    const sx = rect.left + rect.width / 2;
    const sy = rect.top + rect.height / 2;
    label.dispatchEvent(make("pointerdown", sx, sy));
    for (let attempt = 0; attempt < 30; attempt += 1) {
      pip.dispatchEvent(make("pointermove", sx + 30 + attempt, sy + 10));
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (pipDoc.querySelector(".nl-drag-ghost")) break;
    }
    for (let attempt = 0; attempt < 80; attempt += 1) {
      pip.dispatchEvent(make("pointermove", -80 - attempt, -80));
      await new Promise((resolve) => setTimeout(resolve, 10));
      const rootEl = pipDoc.querySelector(".nl-root");
      if (
        pipDoc.querySelector(".nl-popout-hint") &&
        rootEl?.classList.contains("is-detaching-popout")
      ) {
        break;
      }
    }
    const before = {
      hint: pipDoc.querySelectorAll(".nl-popout-hint").length,
      detaching: pipDoc.querySelector(".nl-root")?.classList.contains("is-detaching-popout"),
    };
    pip.dispatchEvent(make("pointerup", -80, -80));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return before;
  });
  expect(preUp).toEqual({ hint: 1, detaching: true });
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root;
    const pipe = doc.nodes["pipe-graph"];
    const pip = (
      window as unknown as { documentPictureInPicture?: { window?: Window | null } }
    ).documentPictureInPicture?.window;
    return {
      rootChildren: root && root.kind === "pipe" ? [...root.children] : [],
      pipe:
        pipe && pipe.kind === "pipe"
          ? { size: pipe.size, crossSize: pipe.crossSize, children: [...pipe.children] }
          : null,
      layers: doc.layers.map((layer) => layer.id),
      nodeIds: Object.keys(doc.nodes).sort(),
      activeLayerId: doc.activeLayerId,
      activePane: doc.layers.find((layer) => layer.id === "workbench")?.activePaneId,
      entries: window.__niriDemo.history.entries.length,
      pipClosed: !pip || pip.closed,
    };
  });
  expect(after.rootChildren).toEqual(beforePopoutRoot);
  expect(after.pipe).toEqual({ size: 360, crossSize: 320, children: ["graph", "symbols"] });
  expect(after.layers).not.toContain("popout");
  expect(after.nodeIds).toEqual(nodeIdsBefore);
  expect(after.activeLayerId).toBe("workbench");
  expect(after.activePane).toBe("graph");
  expect(after.entries).toBe(entriesBefore + 1);
  expect(after.pipClosed).toBe(true);
});
