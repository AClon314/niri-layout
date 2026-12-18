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

test("floating overlay: drag/resize/snap/maximize/keyboard with one-step combined undo", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  await page.locator('#actions button[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  expect(await page.evaluate(() => window.__niriDemo.floatingOpen())).toBe(true);
  expect((await floatingDoc(page)).focusedId).toBe("float-2");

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
  const title1 = page.locator('.nl-floating-window[data-window-id="float-1"] .nl-floating-title');
  const box1 = (await title1.boundingBox())!;
  const historyBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const boundsBefore = (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds;
  await drag(
    page,
    { x: box1.x + box1.width / 2, y: box1.y + box1.height / 2 },
    { x: box1.x + box1.width / 2 + 70, y: box1.y + box1.height / 2 + 45 },
  );
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.x)
    .not.toBe(boundsBefore.x);
  const afterDrag = await floatingDoc(page);
  expect(afterDrag.focusedId).toBe("float-1");
  expect(afterDrag.windows.map((w) => w.id)).toEqual(["float-2", "float-1"]);
  const draggedBounds = afterDrag.windows.find((w) => w.id === "float-1")!.bounds;
  expect(draggedBounds.x).toBeCloseTo(boundsBefore.x + 70, 0);
  expect(draggedBounds.y).toBeCloseTo(boundsBefore.y + 45, 0);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(historyBefore + 1);

  // Undo/redo use the combined history and keep the floating surface focused.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.x)
    .toBe(boundsBefore.x);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.x)
    .toBeCloseTo(draggedBounds.x, 0);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(historyBefore + 1);

  // Resize commits a single set-window-bounds step.
  const se = page.locator(
    '.nl-floating-window[data-window-id="float-1"] [data-floating-resize="se"]',
  );
  const seBox = (await se.boundingBox())!;
  const beforeResize = (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds;
  const entriesBeforeResize = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await drag(
    page,
    { x: seBox.x + seBox.width / 2, y: seBox.y + seBox.height / 2 },
    { x: seBox.x + seBox.width / 2 + 40, y: seBox.y + seBox.height / 2 + 30 },
  );
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.width)
    .toBeCloseTo(beforeResize.width + 40, 0);
  const resized = (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds;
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
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.x)
    .toBe(0);
  const snapped = (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds;
  expect(snapped.width).toBeCloseTo(overlayBox.width / 2, 0);
  expect(snapped.height).toBeCloseTo(overlayBox.height, 0);
  await expect(page.locator(".nl-floating-snap-preview")).toBeHidden();

  // Titlebar double-click maximizes into the work area and restores stored bounds.
  const boundsBeforeMax = { ...snapped };
  await title1.dblclick();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.state)
    .toBe("maximized");
  const frameBox = (await page
    .locator('.nl-floating-window[data-window-id="float-1"]')
    .boundingBox())!;
  expect(frameBox.x).toBeCloseTo(overlayBox.x, 0);
  expect(frameBox.y).toBeCloseTo(overlayBox.y, 0);
  expect(frameBox.width).toBeCloseTo(overlayBox.width, 0);
  expect(frameBox.height).toBeCloseTo(overlayBox.height, 0);
  await title1.dblclick();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.state)
    .toBeUndefined();
  expect((await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds).toEqual(
    boundsBeforeMax,
  );

  // Keyboard move (arrows) and resize (Ctrl+arrows); titlebar remains focusable.
  await title1.click();
  const beforeKeys = (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds;
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.x)
    .toBeCloseTo(beforeKeys.x + 16, 0);
  await page.keyboard.press("Shift+ArrowLeft");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.x)
    .toBeCloseTo(beforeKeys.x + 15, 0);
  const afterMove = (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds;
  expect(afterMove.y).toBeCloseTo(beforeKeys.y, 0);
  await page.keyboard.press("Control+ArrowRight");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-1")!.bounds.width)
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
  await page.locator('#actions button[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");

  await page.evaluate(() => {
    const body = document.querySelector(
      '.nl-floating-window[data-window-id="float-2"] .nl-floating-body',
    )!;
    (window as unknown as { __floatMarker?: Element }).__floatMarker = body.firstElementChild!;
  });

  const win2 = page.locator('.nl-floating-window[data-window-id="float-2"]');
  await win2.locator('[data-floating-action="minimize"]').click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-2")!.state)
    .toBe("minimized");
  const afterMinimize = await floatingDoc(page);
  expect(afterMinimize.focusedId).toBe("float-1");
  await expect(win2).toBeHidden();
  await expect(win2).toHaveAttribute("aria-hidden", "true");
  expect(await win2.evaluate((node) => (node as HTMLElement).inert)).toBe(true);
  await expect(win2).toHaveAttribute("data-floating-active", "false");
  const win1 = page.locator('.nl-floating-window[data-window-id="float-1"]');
  await expect(win1).toHaveAttribute("data-floating-active", "true");
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  const dock = page.locator(".nl-floating-dock");
  await expect(dock).toBeVisible();
  const dockButton = dock.locator('[data-floating-dock-id="float-2"]');
  await expect(dockButton).toContainText("list · floating symbols");
  expect(
    await page.evaluate(() => {
      const marker = (window as unknown as { __floatMarker?: Element }).__floatMarker;
      const body = document.querySelector(
        '.nl-floating-window[data-window-id="float-2"] .nl-floating-body',
      );
      return Boolean(marker && body && body.firstElementChild === marker);
    }),
  ).toBe(true);

  // Dock restores the minimized window, keeps its DOM, and focuses/raises it.
  await dockButton.click();
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((w) => w.id === "float-2")!.state)
    .toBeUndefined();
  const restored = await floatingDoc(page);
  expect(restored.focusedId).toBe("float-2");
  expect(restored.windows.map((w) => w.id)).toEqual(["float-1", "float-2"]);
  await expect(win2).toBeVisible();
  await expect(win2).toHaveAttribute("data-floating-active", "true");
  await expect(win2).not.toHaveAttribute("aria-hidden", "true");
  expect(await win2.evaluate((node) => (node as HTMLElement).inert)).toBe(false);
  await expect(dock).toBeHidden();
  expect(
    await page.evaluate(() => {
      const marker = (window as unknown as { __floatMarker?: Element }).__floatMarker;
      const body = document.querySelector(
        '.nl-floating-window[data-window-id="float-2"] .nl-floating-body',
      );
      return Boolean(marker && body && body.firstElementChild === marker);
    }),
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
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBe("float-2");
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await expect(win2).toHaveAttribute("data-floating-active", "true");

  // Closing removes only the floating window; focus falls back to the sibling.
  await win2.locator('[data-floating-action="close"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  const afterClose = await floatingDoc(page);
  expect(afterClose.windows.map((w) => w.id)).toEqual(["float-1"]);
  expect(afterClose.focusedId).toBe("float-1");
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
  await page.locator('.nl-floating-dock [data-floating-dock-id="float-1"]').click();
  await expect.poll(async () => (await floatingDoc(page)).focusedId).toBe("float-1");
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
  await page.locator('#actions button[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  await page.waitForTimeout(80);
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const win2 = page.locator('.nl-floating-window[data-window-id="float-2"]');
  await win2.locator('[data-floating-action="dockBack"]').click();
  await expect.poll(async () => (await floatingDoc(page)).windows.length).toBe(1);
  const docked = await floatingDoc(page);
  expect(docked.focusedId).toBeNull();
  expect(docked.windows.map((w) => w.id)).toEqual(["float-1"]);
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
  expect(undone.focusedId).toBe("float-2");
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
  await expect.poll(async () => (await floatingDoc(page)).windows.map((w) => w.id)).toEqual([
    "float-1",
  ]);
  await expect(page.locator(".nl-floating-root")).toHaveCount(0);
  await page.locator('#actions button[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  await expect(page.locator('.nl-floating-window[data-window-id="float-1"]')).toBeVisible();
});
