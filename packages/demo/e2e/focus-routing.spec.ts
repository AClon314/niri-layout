import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function layoutJson(page: Page): Promise<string> {
  return page.evaluate(() => window.__niriDemo.layoutJson());
}

async function floatingDoc(page: Page) {
  return page.evaluate(() => window.__niriDemo.floating());
}

async function addStandaloneFloatingWindow(page: Page): Promise<string> {
  return page.evaluate(() => {
    const demo = window.__niriDemo;
    const used = new Set(demo.floating().windows.map((window) => window.id));
    let id = "focus-routing-standalone";
    let suffix = 1;
    while (used.has(id)) {
      suffix += 1;
      id = `focus-routing-standalone-${suffix}`;
    }
    const changed = demo.history.applyFloating({
      type: "add-window",
      window: {
        id,
        title: "focus routing standalone",
        paneType: "list",
        bounds: { x: 90, y: 80, width: 280, height: 190 },
      },
    });
    if (!changed) throw new Error("failed to add standalone floating window");
    return id;
  });
}

test("Alt+V float stays undoable with Alt+Z / redo shortcuts and restores floating focus", async ({
  page,
}) => {
  await open(page);
  const baselineLayout = await layoutJson(page);
  const baselineWindows = (await floatingDoc(page)).windows.map((window) => window.id);

  await page.locator(".nl-layer.is-active .nl-pane-body").first().click({ position: { x: 24, y: 20 } });
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  const floated = await floatingDoc(page);
  expect(floated.windows).toHaveLength(baselineWindows.length + 1);
  const floatedId = floated.windows.find((window) => !baselineWindows.includes(window.id))?.id;
  expect(floatedId).toBeTruthy();
  expect(floated.focusedId).toBe(floatedId);
  const floatedLayout = await layoutJson(page);
  expect(floatedLayout).not.toBe(baselineLayout);
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");

  // Undo/redo use the host's combined history even though floating focus
  // drives the layout adapter's automatic exclusive input.
  await page.keyboard.press("Alt+z");
  expect((await floatingDoc(page)).windows.map((window) => window.id)).toEqual(baselineWindows);
  expect(await layoutJson(page)).toBe(baselineLayout);

  await page.keyboard.press("Alt+Shift+z");
  const redone = await floatingDoc(page);
  expect(redone.windows).toHaveLength(baselineWindows.length + 1);
  expect(redone.focusedId).toBe(floatedId);
  expect(await layoutJson(page)).toBe(floatedLayout);
  await expect(page.locator(`.nl-floating-window[data-window-id="${floatedId}"]`)).toHaveAttribute(
    "data-floating-active",
    "true",
  );
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");

  // Focus target after redo matches the restored floating window, so Alt+V
  // docks that window again instead of acting on a stale window or layout pane.
  await page.keyboard.press("Alt+v");
  expect((await floatingDoc(page)).windows.map((window) => window.id)).toEqual(baselineWindows);
  expect(await layoutJson(page)).toBe(baselineLayout);
});

test("floating focus routes close/global keys to the focused window and never mutates the background layout", async ({
  page,
}) => {
  await open(page);
  const standaloneId = await addStandaloneFloatingWindow(page);
  await page.locator('#actions button[data-action="floating-windows"]').click();
  const windowEl = page.locator(`.nl-floating-window[data-window-id="${standaloneId}"]`);
  await expect(windowEl).toBeVisible();
  await expect(windowEl).toHaveAttribute("data-floating-active", "true");
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");

  const baselineLayout = await layoutJson(page);
  const baselineFloating = await floatingDoc(page);
  const baselineBounds = baselineFloating.windows.find((window) => window.id === standaloneId)!.bounds;

  // Standalone floating focus must not fall through to the background pane.
  await page.keyboard.press("Alt+v");
  expect(await layoutJson(page)).toBe(baselineLayout);
  const afterToggle = await floatingDoc(page);
  expect(afterToggle.windows.map((window) => window.id)).toEqual(
    baselineFloating.windows.map((window) => window.id),
  );
  expect(afterToggle.focusedId).toBe(standaloneId);

  // Layout-scoped actions and navigation are claimed without touching layout.
  for (const key of [
    "Alt+t",
    "Alt+Shift+q",
    "Alt+w",
    "Alt+Shift+r",
    "Alt+Shift+t",
    "Alt+PageDown",
    "Alt+PageUp",
    "Alt+l",
    "Alt+Shift+v",
  ]) {
    await page.keyboard.press(key);
    expect(await layoutJson(page)).toBe(baselineLayout);
  }

  // Layout move/resize chords do not leak to the background; the floating
  // window's own arrow keys move only the focused floating window.
  for (const key of ["Alt+Shift+ArrowLeft", "Alt+Equal", "Alt+Minus"]) {
    await page.keyboard.press(key);
    expect(await layoutJson(page)).toBe(baselineLayout);
  }
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await floatingDoc(page)).windows.find((window) => window.id === standaloneId)!.bounds.x)
    .toBeCloseTo(baselineBounds.x + 16, 0);
  expect(await layoutJson(page)).toBe(baselineLayout);

  // Close targets the focused floating window, never the background pane.
  await page.keyboard.press("Alt+q");
  await expect(
    page.locator(`.nl-floating-window[data-window-id="${standaloneId}"]`),
  ).toHaveCount(0);
  expect(await layoutJson(page)).toBe(baselineLayout);
  expect((await floatingDoc(page)).windows.some((window) => window.id === standaloneId)).toBe(false);
});

test("typing, explicit exclusive, Help modal and host-first still gate shortcuts", async ({ page }) => {
  await open(page);
  const baselineLayout = await layoutJson(page);

  // Text entry keeps its keys (shell/CodeMirror editor).
  await page.locator("#add-kind-select").selectOption("shell");
  await page.locator("#add-count-button").click();
  const editor = page.locator(".nl-layer.is-active .nl-pane .nl-shell-editor .cm-content").last();
  await expect(editor).toBeVisible();
  await editor.focus();
  const beforeTyping = await layoutJson(page);
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Alt+q");
  await page.keyboard.press("Alt+v");
  expect(await layoutJson(page)).toBe(beforeTyping);
  await expect(page.locator(".nl-floating-root")).toHaveCount(0);

  // Explicit runtime exclusive blocks ordinary actions, including host undo,
  // while the exclusive toggle itself stays available.
  await page.locator(".nl-layer.is-active .nl-pane-header").first().click({ position: { x: 12, y: 10 } });
  const beforeExclusiveAdd = await page.evaluate(
    () => Object.keys(window.__niriDemo.doc().nodes).length,
  );
  await page.keyboard.press("Alt+t");
  await expect
    .poll(() => page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length))
    .toBe(beforeExclusiveAdd + 1);
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Alt+z");
  await page.waitForTimeout(80);
  expect(await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length)).toBe(
    beforeExclusiveAdd + 1,
  );
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive");

  // Host-first leaves layout/browser shortcuts alone and skips layout actions.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-input-priority",
      inputPriority: { shortcuts: ["host", "layout", "pane"], gestures: ["layout", "pane", "host"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  const beforeHostFirst = await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length);
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(80);
  expect(await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length)).toBe(
    beforeHostFirst,
  );
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-input-priority",
      inputPriority: { shortcuts: ["layout", "pane", "host"], gestures: ["layout", "pane", "host"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });

  // Help modal blocks every action except closing help; Esc closes it.
  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  const beforeHelp = await layoutJson(page);
  for (const key of ["Alt+t", "Alt+q", "Alt+z", "Alt+v"]) {
    await page.keyboard.press(key);
    expect(await layoutJson(page)).toBe(beforeHelp);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();
  expect(await layoutJson(page)).toBe(beforeHelp);
  expect(await layoutJson(page)).not.toBe(baselineLayout);
});

test("rebound close shortcut targets the focused floating window instead of the background pane", async ({
  page,
}) => {
  await open(page);
  // Rebind close-pane through the Keys panel (persisted override path).
  await page.keyboard.press("Alt+/");
  const row = page.locator('.shortcut-row[data-shortcut-id="close-pane"]');
  await expect(row).toHaveCount(1);
  await row.locator(".shortcut-key-btn").click();
  await page.keyboard.press("Control+Alt+c");
  await expect(row.locator(".shortcut-key-btn")).toContainText(/Ctrl\+Alt\+C|⌘\+⌥\+C/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(0);

  await page.locator(".nl-layer.is-active .nl-pane-body").first().click({ position: { x: 24, y: 20 } });
  const backgroundPaneId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId ?? "";
  });
  expect(backgroundPaneId).not.toBe("");
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  const floating = await floatingDoc(page);
  expect(floating.focusedId).toBeTruthy();
  const activeBackground = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId ?? "";
  });
  expect(activeBackground).not.toBe("");
  expect(activeBackground).not.toBe(backgroundPaneId);

  const windowsBefore = floating.windows.length;
  await page.keyboard.press("Control+Alt+c");
  await expect.poll(async () => (await floatingDoc(page)).windows.length).toBe(windowsBefore - 1);
  expect(
    await page.evaluate((id) => Boolean(window.__niriDemo.doc().nodes[id]), activeBackground),
  ).toBe(true);
  expect(
    await page.evaluate((id) => Boolean(window.__niriDemo.doc().nodes[id]), backgroundPaneId),
  ).toBe(false);
  // Old default key is not active after rebinding.
  expect((await floatingDoc(page)).windows.length).toBe(windowsBefore - 1);
  await page.keyboard.press("Alt+q");
  await page.waitForTimeout(60);
  expect((await floatingDoc(page)).windows.length).toBe(windowsBefore - 1);
});

test("Help restores floating pane focus without stealing the background active pane", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({ position: { x: 24, y: 20 } });
  await page.keyboard.press("Alt+v");
  const win = page.locator(".nl-floating-window");
  await expect(win).toHaveCount(1);
  await expect(win).toHaveAttribute("data-floating-active", "true");
  const floatingPane = win.locator('.nl-floating-body .nl-pane[data-pane-id="graph"]');
  await expect(floatingPane).toBeVisible();
  await floatingPane.locator(".nl-pane-body").click({ position: { x: 24, y: 20 } });
  const baselineLayout = await layoutJson(page);
  const baselineFloating = await floatingDoc(page);
  const focusInsideFloating = () =>
    page.evaluate(() => {
      const root = document.querySelector(".nl-floating-root");
      const active = document.activeElement;
      return Boolean(root && active && root.contains(active));
    });
  expect(await focusInsideFloating()).toBe(true);

  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();

  expect(await layoutJson(page)).toBe(baselineLayout);
  expect((await floatingDoc(page)).focusedId).toBe(baselineFloating.focusedId);
  await expect(win).toHaveAttribute("data-floating-active", "true");
  expect(await focusInsideFloating()).toBe(true);
});

test("Escape keeps floating/settings ownership and respects host-first and explicit exclusive", async ({
  page,
}) => {
  await open(page);
  const rootLabel = page.locator(
    '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await rootLabel.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();

  const standaloneId = await addStandaloneFloatingWindow(page);
  await page.locator('#actions button[data-action="floating-windows"]').click();
  const win = page.locator(`.nl-floating-window[data-window-id="${standaloneId}"]`);
  await expect(win).toHaveAttribute("data-floating-active", "true");
  // Focus moved outside the overlay while the floating window still owns focus.
  await page.locator('#actions button[data-action="theme"]').focus();
  const beforeLayout = await layoutJson(page);
  await page.keyboard.press("Escape");
  await expect(settings).toBeVisible();
  await expect(win).toHaveAttribute("data-floating-active", "true");
  expect((await floatingDoc(page)).focusedId).toBe(standaloneId);
  expect(await layoutJson(page)).toBe(beforeLayout);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-action"))).toBe("theme");

  // Close the overlay; the background settings panel stays open.
  await page.locator('#actions button[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  await expect(settings).toBeVisible();

  // Host-first blocks the global fallback for focus outside the layout.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-input-priority",
      inputPriority: { shortcuts: ["host", "layout", "pane"], gestures: ["layout", "pane", "host"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.locator('#actions button[data-action="theme"]').focus();
  await page.keyboard.press("Escape");
  await expect(settings).toBeVisible();
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-input-priority",
      inputPriority: { shortcuts: ["layout", "pane", "host"], gestures: ["layout", "pane", "host"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.locator('#actions button[data-action="theme"]').focus();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  // Settings still exit via Esc from the layout itself under explicit exclusive.
  await rootLabel.click();
  await expect(settings).toBeVisible();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#layout")).not.toHaveAttribute("data-input-exclusive");
});
