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
  await expect(page.locator(".nl-floating-window")).toHaveCount(3);
  const floated = await floatingDoc(page);
  expect(floated.windows.map((window) => window.id)).toEqual(["float-1", "float-2", "float-3"]);
  expect(floated.focusedId).toBe("float-3");
  expect(floated.windows[2]?.paneRef?.layerId).toBe("float-layer-1");
  const carrier = await layoutDoc(page);
  expect(carrier.layers.find((layer) => layer.id === "float-layer-1")).toMatchObject({
    detached: true,
    rootId: "float-root-1",
  });
  expect(
    (carrier.nodes["float-root-1"] as { children: string[] }).children,
  ).toEqual(["graph"]);
  expect(
    (carrier.nodes["pipe-graph"] as { children: string[] }).children,
  ).toEqual(["symbols"]);
  expect((carrier.nodes.root as { children: string[] }).children).toEqual(rootBefore.rootChildren);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");

  const floatedWin = page.locator('.nl-floating-window[data-window-id="float-3"]');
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
  expect((await floatingDoc(page)).focusedId).toBe("float-3");

  // Alt+V again docks the same branch back into pipe-graph and leaves the
  // floating overlay open without floating focus (layout regains input).
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  const docked = await floatingDoc(page);
  expect(docked.windows.map((window) => window.id)).toEqual(["float-1", "float-2"]);
  expect(docked.focusedId).toBeNull();
  const afterDock = await layoutDoc(page);
  expect(afterDock.layers.some((layer) => layer.id === "float-layer-1")).toBe(false);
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
  await expect(page.locator(".nl-floating-window")).toHaveCount(3);
  expect((await floatingDoc(page)).focusedId).toBe("float-3");
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");
  await expect(
    page.locator(
      '.nl-floating-window[data-window-id="float-3"] .nl-floating-body .nl-pane[data-pane-id="graph"]',
    ),
  ).toBeVisible();
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toHaveCount(0);
  // Redo docks it back again as one step.
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  expect((await layoutDoc(page)).layers.some((layer) => layer.id === "float-layer-1")).toBe(false);
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toBeVisible();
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
  await expect(page.locator(".nl-floating-window")).toHaveCount(3);
  const floatedDoc = await layoutDoc(page);
  expect(
    (floatedDoc.nodes.root as { children: string[] }).children,
  ).not.toContain("pipe-source");
  expect(
    (floatedDoc.nodes["float-root-1"] as { children: string[] }).children,
  ).toEqual(["pipe-source"]);
  const floating = await floatingDoc(page);
  expect(floating.focusedId).toBe("float-3");
  const win = page.locator('.nl-floating-window[data-window-id="float-3"]');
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
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        const layer = doc.layers.find((item) => item.id === "float-layer-1");
        return layer?.activePaneId ?? null;
      }),
    )
    .toBe("diagnostics");
  expect((await floatingDoc(page)).focusedId).toBe("float-3");

  // Toggling by the carrier node id (or shortcut from the focused floating
  // window) docks the entire pipe back at its original slot and size.
  await page.keyboard.press("Alt+v");
  await expect(page.locator(".nl-floating-window")).toHaveCount(2);
  const restored = await layoutDoc(page);
  expect(
    (restored.nodes.root as { children: string[] }).children,
  ).toEqual(before.rootChildren);
  expect(
    (restored.nodes["pipe-source"] as { children: string[] }).children,
  ).toEqual(before.children);
  expect((restored.nodes["pipe-source"] as { size?: unknown }).size).toBe(before.size);
  expect(restored.layers.some((layer) => layer.id === "float-layer-1")).toBe(false);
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
