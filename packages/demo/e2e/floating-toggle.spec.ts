import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function floatingDoc(page: Page) {
  return page.evaluate(() => window.__niriDemo.floating());
}

async function layoutDoc(page: Page) {
  return page.evaluate(() => window.__niriDemo.doc());
}

test("Alt+V floats active pane into a live floating niri layout and docks it back with combined undo/redo", async ({
  page,
}) => {
  await open(page);
  expect((await floatingDoc(page)).windows).toEqual([]);
  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  const rootBefore = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      rootChildren: [...(doc.nodes.root as { children: string[] }).children],
      pipeGraphChildren: [...(doc.nodes["pipe-graph"] as { children: string[] }).children],
    };
  });
  await expect(page.locator(".nl-floating-root")).toHaveCount(0);
  // The shortcut is in the Keys panel with the niri-style Alt+V default.
  await page.keyboard.press("Alt+/");
  await expect(
    page.locator('.shortcut-row[data-shortcut-id="toggle-floating"] .shortcut-key-btn'),
  ).toContainText("Alt+V");
  await page.keyboard.press("Escape");

  // Focus the seed active pane's body, then toggle it into the floating layer.
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({ position: { x: 48, y: 30 } });
  await expect.poll(async () => (await layoutDoc(page)).activeLayerId).toBe("workbench");
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  const floated = await floatingDoc(page);
  expect(floated.windows).toHaveLength(1);
  const floatedId = floated.windows[0]!.id;
  expect(floated.focusedId).toBe(floatedId);
  const carrierLayerId = floated.windows[0]!.paneRef?.layerId;
  expect(carrierLayerId).toBeTruthy();
  const carrier = await layoutDoc(page);
  const carriedLayer = carrier.layers.find((layer) => layer.id === carrierLayerId);
  expect(carriedLayer?.detached).toBe(true);
  expect(carriedLayer?.rootId).toBeTruthy();
  expect(
    (carrier.nodes[carriedLayer!.rootId] as { children: string[] }).children,
  ).toEqual(["graph"]);
  expect(
    (carrier.nodes["pipe-graph"] as { children: string[] }).children,
  ).toEqual(["symbols"]);
  expect((carrier.nodes.root as { children: string[] }).children).toEqual(rootBefore.rootChildren);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");

  const floatedWin = page.locator(`.nl-floating-window[data-window-id="${floatedId}"]`);
  await expect(floatedWin).toHaveAttribute("data-floating-active", "true");
  await expect(
    floatedWin.locator(".nl-floating-title .nl-floating-title-text"),
  ).toHaveText("graph · call graph");
  // The floating body hosts a real mounted niri layout for the moved branch,
  // while the main scrolling layout has reflowed without it.
  await expect(floatedWin.locator(".nl-floating-body > .nl-root")).toHaveCount(1);
  await expect(
    floatedWin.locator('.nl-floating-body .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="symbols"]')).toBeVisible();

  // Interacting inside the floating niri layout keeps the floating window
  // focused and syncs focus commands into the main document's carrier layer.
  await floatedWin
    .locator('.nl-floating-body .nl-pane[data-pane-id="graph"] .nl-pane-body')
    .click({ position: { x: 48, y: 30 } });
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");
  expect((await floatingDoc(page)).focusedId).toBe(floatedId);

  // Docking the last window restores layout input and closes the overlay
  // instead of forcing the empty demo card over the workbench.
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-window")).toHaveCount(0);
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  await expect(page.locator(".nl-floating-empty")).not.toBeVisible();
  const docked = await floatingDoc(page);
  expect(docked.windows).toEqual([]);
  expect(docked.focusedId).toBeNull();
  const afterDock = await layoutDoc(page);
  expect(afterDock.layers.some((layer) => layer.id === carrierLayerId)).toBe(false);
  expect(
    (afterDock.nodes["pipe-graph"] as { children: string[] }).children,
  ).toEqual(rootBefore.pipeGraphChildren);
  expect((afterDock.nodes.root as { children: string[] }).children).toEqual(rootBefore.rootChildren);
  await expect(page.locator("#layout")).not.toHaveAttribute("data-input-exclusive", "true");
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 2,
  );

  // Undo restores the floating branch/window/focus and its live inner mount.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  await expect(page.locator(".nl-floating-root")).toBeVisible();
  expect((await floatingDoc(page)).focusedId).toBe(floatedId);
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");
  await expect(
    page.locator(
      `.nl-floating-window[data-window-id="${floatedId}"] .nl-floating-body .nl-pane[data-pane-id="graph"]`,
    ),
  ).toBeVisible();
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  // Redo docks it back again as one step and closes the empty overlay again.
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(0);
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  expect((await layoutDoc(page)).layers.some((layer) => layer.id === carrierLayerId)).toBe(false);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toBeVisible();
});

test("reloading keeps one owner for a floating pane and docking restores it", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-layout-host")).toHaveCount(1);
  await expect(page.locator('#actions button[data-action="floating-windows"]')).toContainText(
    "Floating (1)",
  );
  await page.waitForTimeout(260);
  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  const button = page.locator('#actions button[data-action="floating-windows"]');
  await expect(button).toHaveAttribute("data-floating-count", "1");
  await expect(button).toContainText("Floating (1)");
  await expect(page.locator(".nl-floating-root")).toHaveCount(0);
  await button.click();
  const graph = page.locator('.nl-pane[data-pane-id="graph"]');
  await expect(graph).toHaveCount(1);
  await expect(page.locator(".nl-floating-layout-host").locator(graph)).toBeVisible();
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-layout-host")).toHaveCount(0);
  await expect(page.locator(".nl-floating-root")).toBeHidden();
  await expect(graph).toBeVisible();
});

test("reset removes only layout-owned windows and undo restores the pair", async ({ page }) => {
  await open(page);
  await page.locator('[data-action="floating-windows"]').click();
  await expect(page.locator(".nl-floating-empty")).toBeVisible();
  await page.locator("[data-floating-load-demo]").click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  const standaloneIds = (await floatingDoc(page)).windows.map((window) => window.id);
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("graph"))).toBe(true);
  const hosts = page.locator(".nl-floating-layout-host");
  await expect(hosts).toHaveCount(1);
  expect((await floatingDoc(page)).windows).toHaveLength(3);
  await page.locator('button[data-action="reset"]').click();
  await expect(hosts).toHaveCount(0);
  expect((await floatingDoc(page)).windows.map((window) => window.id)).toEqual(standaloneIds);
  await page.locator('button[data-action="undo"]').click();
  await expect(hosts.locator('[data-pane-id="graph"]')).toBeVisible();
  const detached = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.some((layer) => {
      if (!layer.detached) return false;
      const root = doc.nodes[layer.rootId] as { children?: string[] } | undefined;
      return Boolean(root?.children?.includes("graph"));
    });
  });
  expect(detached).toBe(true);
});

test("toggleFloating(nodeId) floats and docks a whole pipe while preserving children and size", async ({
  page,
}) => {
  await open(page);
  const before = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      rootChildren: [...(doc.nodes.root as { children: string[] }).children],
      children: [...(doc.nodes["pipe-source"] as { children: string[] }).children],
      size: (doc.nodes["pipe-source"] as { size?: unknown }).size,
    };
  });
  expect(
    await page.evaluate(() => window.__niriDemo.toggleFloating("pipe-source")),
  ).toBe(true);
  await expect(page.locator(".nl-floating-window")).toHaveCount(1);
  const floatedDoc = await layoutDoc(page);
  expect(
    (floatedDoc.nodes.root as { children: string[] }).children,
  ).not.toContain("pipe-source");
  const floating = await floatingDoc(page);
  expect(floating.windows).toHaveLength(1);
  const windowId = floating.windows[0]!.id;
  const carrierLayerId = floating.windows[0]!.paneRef?.layerId;
  expect(carrierLayerId).toBeTruthy();
  expect(floating.focusedId).toBe(windowId);
  const carriedLayer = floatedDoc.layers.find((layer) => layer.id === carrierLayerId);
  expect(carriedLayer?.detached).toBe(true);
  expect(
    (floatedDoc.nodes[carriedLayer!.rootId] as { children: string[] }).children,
  ).toEqual(["pipe-source"]);
  const win = page.locator(`.nl-floating-window[data-window-id="${windowId}"]`);
  await expect(win).toHaveAttribute("data-floating-active", "true");
  for (const paneId of before.children) {
    await expect(win.locator(`.nl-pane[data-pane-id="${paneId}"]`)).toBeVisible();
  }
  // Keyboard focus navigation inside the floating niri layout runs on the
  // carrier layer and syncs back through the main document/history.
  await win
    .locator('.nl-pane[data-pane-id="source"] .nl-pane-body')
    .click({ position: { x: 48, y: 30 } });
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(async () =>
      page.evaluate((layerId) => {
        const doc = window.__niriDemo.doc();
        const layer = doc.layers.find((item) => item.id === layerId);
        return layer?.activePaneId ?? null;
      }, carrierLayerId),
    )
    .toBe("diagnostics");
  expect((await floatingDoc(page)).focusedId).toBe(windowId);

  // Toggling by the carrier node id (or shortcut from the focused floating
  // window) docks the entire pipe back at its original slot and size.
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-window")).toHaveCount(0);
  const restored = await layoutDoc(page);
  expect(
    (restored.nodes.root as { children: string[] }).children,
  ).toEqual(before.rootChildren);
  expect(
    (restored.nodes["pipe-source"] as { children: string[] }).children,
  ).toEqual(before.children);
  expect((restored.nodes["pipe-source"] as { size?: unknown }).size).toBe(before.size);
  expect(restored.layers.some((layer) => layer.id === carrierLayerId)).toBe(false);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="source"]')).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating())).toBe(true);
});

test("topbar GitHub icon and F1 help button live in the scrollable state group before Flow", async ({
  page,
}) => {
  await open(page);
  const order = await page.evaluate(() => {
    const state = document.querySelector('.toolbar-group[data-toolbar-group="state"]')!;
    const children = Array.from(state.children).map((child) => {
      if (child.id === "github-link") return "github";
      if (child.id === "help-button") return "help";
      if (child instanceof HTMLElement && child.dataset.action) return `action:${child.dataset.action}`;
      return child.tagName.toLowerCase();
    });
    const actions = document.querySelector("#actions") as HTMLElement;
    const style = getComputedStyle(actions);
    const github = document.querySelector("#github-link") as HTMLAnchorElement;
    const help = document.querySelector("#help-button") as HTMLButtonElement;
    return {
      children,
      inActions: Boolean(github.closest("#actions") && help.closest("#actions")),
      overflowX: style.overflowX,
      githubHref: github.getAttribute("href"),
      githubTarget: github.getAttribute("target"),
      githubRel: github.getAttribute("rel"),
      githubSvg: github.querySelectorAll("svg path").length,
      helpText: help.textContent,
      fixedToolbarButtons: document.querySelectorAll(".toolbar > #help-button").length,
    };
  });
  expect(order.inActions).toBe(true);
  expect(order.overflowX).toBe("auto");
  expect(order.fixedToolbarButtons).toBe(0);
  expect(order.children.indexOf("github")).toBeLessThan(order.children.indexOf("help"));
  expect(order.children.indexOf("help")).toBeLessThan(order.children.indexOf("action:pipe-flow"));
  expect(order.children.indexOf("github")).toBe(0);
  expect(order.githubHref).toBe("https://github.com/AClon314/niri-layout");
  expect(order.githubTarget).toBe("_blank");
  expect(order.githubRel).toContain("noopener");
  expect(order.githubSvg).toBeGreaterThan(0);
  expect(order.helpText).toBe("?");
  await page.locator("#help-button").click();
  await expect(page.locator("#help")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();
});
