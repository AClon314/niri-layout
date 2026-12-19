import { expect, test, type Page } from "@playwright/test";

async function floatingDoc(page: Page) {
  return page.evaluate(() => window.__niriDemo.floating());
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 10,
): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 8, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

async function loadDemo(page: Page): Promise<void> {
  await page.locator('#actions button[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-empty")).toBeVisible();
  await page.locator("[data-floating-load-demo]").click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
}

async function demoWindowIds(page: Page): Promise<[string, string]> {
  const windows = (await floatingDoc(page)).windows;
  expect(windows).toHaveLength(2);
  return [windows[0]!.id, windows[1]!.id];
}

test("fresh workspace: empty floating overlay, explicit close/load and undoable demo samples", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  expect((await floatingDoc(page)).windows).toEqual([]);
  expect((await floatingDoc(page)).focusedId).toBeNull();
  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  const button = page.locator('#actions button[data-action="floating-windows"]');
  await expect(button).toHaveText("Floating");
  await expect(button).toHaveAttribute("data-floating-count", "0");

  // Opening an empty overlay shows an explicitly dismissible sample loader.
  await button.click();
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  await expect(page.locator(".nl-floating-window")).toHaveCount(0);
  await expect(page.locator(".nl-floating-empty")).toBeVisible();
  const close = page.locator("[data-floating-empty-close]");
  await expect(close).toHaveAttribute("aria-label", "Close floating overlay");
  expect(await page.evaluate(() => window.__niriDemo.floatingOpen())).toBe(true);
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
  await close.click();
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  expect(await page.evaluate(() => window.__niriDemo.floatingOpen())).toBe(false);

  // Toolbar still hides and re-shows the overlay with the same empty state.
  await button.click();
  await expect(page.locator(".nl-floating-empty")).toBeVisible();
  await button.click();
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  await button.click();
  await expect(page.locator(".nl-floating-empty")).toBeVisible();

  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await page.locator("[data-floating-load-demo]").click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  await expect(page.locator(".nl-floating-empty")).toBeHidden();
  const loaded = await floatingDoc(page);
  expect(loaded.windows.map((window) => window.title)).toEqual([
    "graph · floating call graph",
    "list · floating symbols",
  ]);
  const focusedId = loaded.focusedId;
  expect(focusedId).toBe(loaded.windows[1]?.id);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore + 1);
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
  await expect(button).toContainText("Floating (2)");
  await expect(button).toHaveAttribute("data-floating-count", "2");

  // Loading samples is one undo step; removing the last window closes the
  // overlay instead of forcing the empty demo card over the layout.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(async () => (await floatingDoc(page)).windows.length).toBe(0);
  expect((await floatingDoc(page)).focusedId).toBeNull();
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  await expect(page.locator(".nl-floating-empty")).not.toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.floatingOpen())).toBe(false);
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore);

  // Redo restores and focuses the floating windows again.
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  expect((await floatingDoc(page)).focusedId).toBe(focusedId);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
});

test("floating overlay: drag/resize/snap/maximize/keyboard with one-step combined undo", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  await loadDemo(page);
  const [firstId, secondId] = await demoWindowIds(page);
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  expect(await page.evaluate(() => window.__niriDemo.floatingOpen())).toBe(true);
  expect((await floatingDoc(page)).focusedId).toBe(secondId);

  // Overlay inherits layout theme/density and sits inside the active .nl-root.
  const overlayBox = (await page.locator(".nl-floating-root").boundingBox())!;
  expect(
    await page.evaluate(() => {
      const root = document.querySelector(".nl-root")!;
      const floating = document.querySelector(".nl-floating-root")!;
      return floating.parentElement === root;
    }),
  ).toBe(true);

  // Dragging the titlebar focuses/raises the window and commits one bounds step.
  const title1 = page.locator(`.nl-floating-window[data-window-id="${firstId}"] .nl-floating-title`);
  const box1 = (await title1.boundingBox())!;
  const historyBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const boundsBefore = (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds;
  await drag(
    page,
    { x: box1.x + box1.width / 2, y: box1.y + box1.height / 2 },
    { x: box1.x + box1.width / 2 + 70, y: box1.y + box1.height / 2 + 45 },
  );
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.x)
    .not.toBe(boundsBefore.x);
  const afterDrag = await floatingDoc(page);
  expect(afterDrag.focusedId).toBe(firstId);
  expect(afterDrag.windows.map((w) => w.id)).toEqual([secondId, firstId]);
  const draggedBounds = afterDrag.windows.find((w) => w.id === firstId)!.bounds;
  expect(draggedBounds.x).toBeCloseTo(boundsBefore.x + 70, 0);
  expect(draggedBounds.y).toBeCloseTo(boundsBefore.y + 45, 0);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(historyBefore + 1);

  // Undo/redo use the combined history and keep the floating surface focused.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.x)
    .toBe(boundsBefore.x);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.x)
    .toBeCloseTo(draggedBounds.x, 0);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(historyBefore + 1);

  // Resize commits a single set-window-bounds step.
  const se = page.locator(
    `.nl-floating-window[data-window-id="${firstId}"] [data-floating-resize="se"]`,
  );
  const seBox = (await se.boundingBox())!;
  const beforeResize = (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds;
  const entriesBeforeResize = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await drag(
    page,
    { x: seBox.x + seBox.width / 2, y: seBox.y + seBox.height / 2 },
    { x: seBox.x + seBox.width / 2 + 40, y: seBox.y + seBox.height / 2 + 30 },
  );
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.width)
    .toBeCloseTo(beforeResize.width + 40, 0);
  const resized = (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds;
  expect(resized.height).toBeCloseTo(beforeResize.height + 30, 0);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBeforeResize + 1,
  );

  // Dragging toward the left edge previews a half-screen snap and commits it.
  const titleBox = (await title1.boundingBox())!;
  await page.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(overlayBox.x + 8, overlayBox.y + overlayBox.height / 2, { steps: 10 });
  await expect(page.locator(".nl-floating-snap-preview")).toBeVisible();
  await expect(page.locator(".nl-floating-snap-preview")).toHaveAttribute("data-zone", "left");
  await page.mouse.up();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.x)
    .toBe(0);
  const snapped = (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds;
  expect(snapped.width).toBeCloseTo(overlayBox.width / 2, 0);
  expect(snapped.height).toBeCloseTo(overlayBox.height, 0);
  await expect(page.locator(".nl-floating-snap-preview")).toBeHidden();

  // Titlebar double-click maximizes into the work area and restores stored bounds.
  const boundsBeforeMax = { ...snapped };
  await title1.dblclick();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.state)
    .toBe("maximized");
  const frameBox = (await page
    .locator(`.nl-floating-window[data-window-id="${firstId}"]`)
    .boundingBox())!;
  expect(frameBox.x).toBeCloseTo(overlayBox.x, 0);
  expect(frameBox.y).toBeCloseTo(overlayBox.y, 0);
  expect(frameBox.width).toBeCloseTo(overlayBox.width, 0);
  expect(frameBox.height).toBeCloseTo(overlayBox.height, 0);
  await title1.dblclick();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.state)
    .toBeUndefined();
  expect((await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds).toEqual(
    boundsBeforeMax,
  );

  // Keyboard move (arrows) and resize (Ctrl+arrows); titlebar remains focusable.
  await title1.click();
  const beforeKeys = (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds;
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.x)
    .toBeCloseTo(beforeKeys.x + 16, 0);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.x)
    .toBeCloseTo(beforeKeys.x + 15, 0);
  const afterMove = (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds;
  expect(afterMove.y).toBeCloseTo(beforeKeys.y, 0);
  await page.keyboard.press("Control+ArrowRight");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === firstId)!.bounds.width)
    .toBeCloseTo(beforeKeys.width + 16, 0);

  // Floating operations never touch LayoutDoc.
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
});

test("floating minimize retains content DOM, falls back focus, dock restores and layout click releases exclusive input", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  await loadDemo(page);
  const [firstId, secondId] = await demoWindowIds(page);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");

  await page.evaluate((id) => {
    const body = document.querySelector(
      `.nl-floating-window[data-window-id="${id}"] .nl-floating-body`,
    )!;
    (window as unknown as { __floatMarker?: Element }).__floatMarker = body.firstElementChild!;
  }, secondId);

  const win2 = page.locator(`.nl-floating-window[data-window-id="${secondId}"]`);
  await win2.locator('[data-floating-action="minimize"]').click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === secondId)!.state)
    .toBe("minimized");
  const afterMinimize = await floatingDoc(page);
  expect(afterMinimize.focusedId).toBe(firstId);
  await expect(win2).toBeHidden();
  await expect(win2).toHaveAttribute("aria-hidden", "true");
  expect(await win2.evaluate((node) => (node as HTMLElement).inert)).toBe(true);
  await expect(win2).toHaveAttribute("data-floating-active", "false");
  const win1 = page.locator(`.nl-floating-window[data-window-id="${firstId}"]`);
  await expect(win1).toHaveAttribute("data-floating-active", "true");
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  const dock = page.locator(".nl-floating-dock");
  await expect(dock).toBeVisible();
  const dockButton = dock.locator(`[data-floating-dock-id="${secondId}"]`);
  await expect(dockButton).toContainText("list · floating symbols");
  expect(
    await page.evaluate((id) => {
      const marker = (window as unknown as { __floatMarker?: Element }).__floatMarker;
      const body = document.querySelector(
        `.nl-floating-window[data-window-id="${id}"] .nl-floating-body`,
      );
      return Boolean(marker && body && body.firstElementChild === marker);
    }, secondId),
  ).toBe(true);

  // Dock restores the minimized window, keeps its DOM, and focuses/raises it.
  await dockButton.click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === secondId)!.state)
    .toBeUndefined();
  const restored = await floatingDoc(page);
  expect(restored.focusedId).toBe(secondId);
  expect(restored.windows.map((w) => w.id)).toEqual([firstId, secondId]);
  await expect(win2).toBeVisible();
  await expect(win2).toHaveAttribute("data-floating-active", "true");
  await expect(win2).not.toHaveAttribute("aria-hidden", "true");
  expect(await win2.evaluate((node) => (node as HTMLElement).inert)).toBe(false);
  await expect(dock).toBeHidden();
  expect(
    await page.evaluate((id) => {
      const marker = (window as unknown as { __floatMarker?: Element }).__floatMarker;
      const body = document.querySelector(
        `.nl-floating-window[data-window-id="${id}"] .nl-floating-body`,
      );
      return Boolean(marker && body && body.firstElementChild === marker);
    }, secondId),
  ).toBe(true);

  // Clicking layout background releases floating focus and layout exclusive input.
  const rootBox = (await page.locator(".nl-root").boundingBox())!;
  await page.mouse.click(rootBox.x + 4, rootBox.y + 4);
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBeNull();
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
  await expect(win2).toHaveAttribute("data-floating-active", "false");
  await expect(win1).toHaveAttribute("data-floating-active", "false");

  // Clicking a window raises it again and re-engages exclusive input.
  await win2.locator(".nl-floating-title").click();
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBe(secondId);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await expect(win2).toHaveAttribute("data-floating-active", "true");

  // Closing removes only the floating window; focus falls back to the sibling.
  await win2.locator('[data-floating-action="close"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  const afterClose = await floatingDoc(page);
  expect(afterClose.windows.map((w) => w.id)).toEqual([firstId]);
  expect(afterClose.focusedId).toBe(firstId);
  expect(
    await page.evaluate(() => {
      const marker = (window as unknown as { __floatMarker?: Element }).__floatMarker;
      return Boolean(marker && !document.body.contains(marker));
    }),
  ).toBe(true);

  // Minimizing the last visible window yields no floating focus and releases input.
  await win1.locator('[data-floating-action="minimize"]').click();
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBeNull();
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
  await expect(page.locator(".nl-floating-dock")).toBeVisible();
  await page.locator(`.nl-floating-dock [data-floating-dock-id="${firstId}"]`).click();
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBe(firstId);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
});

test("floating dock-back combines layout + floating undo and both docs survive reload", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  const paneCountBefore = await page.evaluate(
    () => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
  );
  await loadDemo(page);
  const [, secondId] = await demoWindowIds(page);
  await page.waitForTimeout(80);
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const win2 = page.locator(`.nl-floating-window[data-window-id="${secondId}"]`);
  await win2.locator('[data-floating-action="dockBack"]').click();
  await expect.poll(async () => (await floatingDoc(page)).windows.length).toBe(1);
  const docked = await floatingDoc(page);
  expect(docked.focusedId).toBeNull();
  const remainingId = docked.windows[0]!.id;
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
      ),
    )
    .toBe(paneCountBefore + 1);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  // The new pane title comes from the floating window.
  await expect(
    page.locator('.nl-pane[data-pane-type="list"]', { hasText: "list · floating symbols" }).first(),
  ).toBeVisible();

  // One undo restores both the layout pane count and the floating window/focus.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(async () => (await floatingDoc(page)).windows.length).toBe(2);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
      ),
    )
    .toBe(paneCountBefore);
  const undone = await floatingDoc(page);
  expect(undone.focusedId).toBe(secondId);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);

  // Redo applies the combined dock-back again as one step.
  await page.locator('#actions button[data-action="redo"]').click();
  await expect.poll(async () => (await floatingDoc(page)).windows.length).toBe(1);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
      ),
    )
    .toBe(paneCountBefore + 1);

  // Layout and floating docs persist under separate keys and both restore.
  await page.waitForTimeout(380);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith("niri-layout-demo/v0.1.0")),
    ),
  ).toEqual(expect.arrayContaining(["niri-layout-demo/v0.1.0", "niri-layout-demo/v0.1.0/floating"]));
  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
      ),
    )
    .toBe(paneCountBefore + 1);
  await expect.poll(async () => (await floatingDoc(page)).windows.map((w) => w.id)).toEqual([remainingId]);
  await expect(page.locator(".nl-floating-root")).toHaveCount(0);
  const floatingButton = page.locator('#actions button[data-action="floating-windows"]');
  await expect(floatingButton).toContainText("Floating (1)");
  await expect(floatingButton).toHaveAttribute("data-floating-count", "1");
  await floatingButton.click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  await expect(page.locator(`.nl-floating-window[data-window-id="${remainingId}"]`)).toBeVisible();
});

test("reload restores saved user floating windows as discoverable with minimized state and focus", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({ position: { x: 48, y: 30 } });
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  const firstUserId = (await floatingDoc(page)).windows[0]!.id;
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  const userIds = (await floatingDoc(page)).windows.map((window) => window.id);
  const secondUserId = userIds[1]!;
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBe(secondUserId);
  await page
    .locator(`.nl-floating-window[data-window-id="${secondUserId}"] [data-floating-action="minimize"]`)
    .click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === secondUserId)?.state)
    .toBe("minimized");
  expect((await floatingDoc(page)).focusedId).toBe(firstUserId);
  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  await page.waitForTimeout(380);

  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  const restored = await floatingDoc(page);
  expect(restored.windows.map((w) => w.id)).toEqual(userIds);
  expect(restored.windows.find((w) => w.id === secondUserId)?.state).toBe("minimized");
  expect(restored.focusedId).toBe(firstUserId);
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
  const button = page.locator('#actions button[data-action="floating-windows"]');
  await expect(button).toHaveAttribute("data-floating-count", "2");
  await expect(button).toHaveAttribute("data-floating-minimized", "1");
  await expect(button).toContainText("Floating (2)");
  await expect(page.locator(".nl-floating-root")).toHaveCount(0);

  await button.click();
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  await expect(page.locator(`.nl-floating-window[data-window-id="${firstUserId}"]`)).toHaveAttribute(
    "data-floating-active",
    "true",
  );
  await expect(page.locator(`.nl-floating-window[data-window-id="${secondUserId}"]`)).toBeHidden();
  await expect(page.locator(`.nl-floating-dock [data-floating-dock-id="${secondUserId}"]`)).toBeVisible();
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");
  // Layout ownership stays exclusive: floated panes live only in their carriers.
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="source"]')).toHaveCount(0);
  await page.locator(`.nl-floating-dock [data-floating-dock-id="${secondUserId}"]`).click();
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBe(secondUserId);
  await expect(page.locator(`.nl-floating-window[data-window-id="${secondUserId}"]`)).toBeVisible();
});
