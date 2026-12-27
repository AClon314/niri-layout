import { expect, test, type Page } from "@playwright/test";
import { clearLayout } from "./helpers.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function layoutDoc(page: Page) {
  return page.evaluate(() => window.__niriDemo.doc());
}

async function windowLayers(page: Page) {
  return page.evaluate(() =>
    window.__niriDemo
      .doc()
      .layers.filter((layer) => layer.window !== undefined)
      .map((layer) => ({ ...layer })),
  );
}

test("Alt+V floats the active pane into a window layer and docks it back with undo/redo", async ({
  page,
}) => {
  await open(page);
  expect(await windowLayers(page)).toEqual([]);
  await expect(page.locator(".nl-floating-root, .nl-floating-window")).toHaveCount(0);
  expect(await page.evaluate(() => window.__niriDemo.runAction("floating-windows"))).toBe(false);

  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  const rootBefore = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return {
      rootChildren: [...(doc.nodes.root as { children: string[] }).children],
      pipeGraphChildren: [...(doc.nodes["pipe-graph"] as { children: string[] }).children],
    };
  });

  // Alt+V is documented in Keys with its default binding.
  await page.keyboard.press("Alt+/");
  await expect(
    page.locator('.shortcut-row[data-shortcut-id="toggle-floating"] .shortcut-key-btn'),
  ).toContainText("Alt+V");
  await page.keyboard.press("Escape");

  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 48, y: 30 },
  });
  await expect.poll(async () => (await layoutDoc(page)).activeLayerId).toBe("workbench");
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);

  const floated = await windowLayers(page);
  expect(floated).toHaveLength(1);
  const layer = floated[0]!;
  expect(layer.id).toMatch(/^float-layer-\d+$/);
  expect(layer.detached).toBeUndefined();
  expect(layer.window).toEqual({ width: expect.any(Number), height: expect.any(Number) });
  expect(layer.world).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  expect(layer.activePaneId).toBe("graph");

  const doc = await layoutDoc(page);
  expect(doc.activeLayerId).toBe(layer.id);
  expect(
    (doc.nodes[layer.rootId] as { children: string[] }).children,
  ).toEqual(["graph"]);
  expect(
    (doc.nodes["pipe-graph"] as { children: string[] }).children,
  ).toEqual(["symbols"]);
  expect(
    (doc.nodes.root as { children: string[] }).children,
  ).toEqual(rootBefore.rootChildren);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );

  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await expect(windowLayer).toBeVisible();
  await expect(windowLayer.locator(".nl-pane[data-pane-id='graph']")).toBeVisible();
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="symbols"]'),
  ).toBeVisible();
  await expect(page.locator(".nl-floating-root, .nl-floating-window")).toHaveCount(0);
  // No nested layout mount: the window layer lives in the main .nl-root.
  await expect(page.locator(".nl-root .nl-root")).toHaveCount(0);

  await windowLayer
    .locator('.nl-pane[data-pane-id="graph"] .nl-pane-body')
    .click({ position: { x: 48, y: 30 } });
  expect((await layoutDoc(page)).activeLayerId).toBe(layer.id);

  // Alt+V on the active window layer docks it back into the original slot.
  await page.keyboard.press("Alt+v");
  await expect(windowLayer).toHaveCount(0);
  const docked = await layoutDoc(page);
  expect(docked.layers.map((item) => item.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(docked.activeLayerId).toBe("workbench");
  expect(
    (docked.nodes["pipe-graph"] as { children: string[] }).children,
  ).toEqual(rootBefore.pipeGraphChildren);
  expect(
    (docked.nodes.root as { children: string[] }).children,
  ).toEqual(rootBefore.rootChildren);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 2,
  );

  // Undo restores the window layer + branch; redo docks it again in one step.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(windowLayer).toHaveCount(1);
  await expect(windowLayer).toBeVisible();
  await expect(windowLayer.locator(".nl-pane[data-pane-id='graph']")).toBeVisible();
  expect((await layoutDoc(page)).activeLayerId).toBe(layer.id);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toHaveCount(0);
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(windowLayer).toHaveCount(0);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();
});

test("toggleFloating(nodeId) floats and docks a whole pipe while preserving children, size and keyboard navigation", async ({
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
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("pipe-source"))).toBe(true);
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const floatedDoc = await layoutDoc(page);
  expect(
    (floatedDoc.nodes.root as { children: string[] }).children,
  ).not.toContain("pipe-source");
  const layers = await windowLayers(page);
  expect(layers).toHaveLength(1);
  const layer = layers[0]!;
  expect(layer.world).toEqual({ x: expect.any(Number), y: expect.any(Number) });
  expect(layer.window).toEqual({ width: expect.any(Number), height: expect.any(Number) });
  expect(floatedDoc.activeLayerId).toBe(layer.id);
  expect(layer.activePaneId).toBe("source");
  expect(
    (floatedDoc.nodes[layer.rootId] as { children: string[] }).children,
  ).toEqual(["pipe-source"]);

  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await expect(windowLayer).toBeVisible();
  for (const paneId of before.children) {
    await expect(
      windowLayer.locator(`.nl-pane[data-pane-id="${paneId}"]`),
    ).toBeVisible();
  }
  await expect(page.locator(".nl-floating-root, .nl-floating-window")).toHaveCount(0);

  // Keyboard navigation operates inside the carrier layer and syncs to doc.
  await windowLayer
    .locator('.nl-pane[data-pane-id="source"] .nl-pane-body')
    .click({ position: { x: 48, y: 30 } });
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(() =>
      page.evaluate((layerId) => {
        const doc = window.__niriDemo.doc();
        return doc.layers.find((item) => item.id === layerId)?.activePaneId ?? null;
      }, layer.id),
    )
    .toBe("diagnostics");
  expect((await layoutDoc(page)).activeLayerId).toBe(layer.id);

  const entriesBeforeDock = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await page.keyboard.press("Alt+v");
  await expect(windowLayer).toHaveCount(0);
  const restored = await layoutDoc(page);
  expect(
    (restored.nodes.root as { children: string[] }).children,
  ).toEqual(before.rootChildren);
  expect(
    (restored.nodes["pipe-source"] as { children: string[] }).children,
  ).toEqual(before.children);
  expect((restored.nodes["pipe-source"] as { size?: unknown }).size).toBe(before.size);
  expect(restored.activeLayerId).toBe("workbench");
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="source"]'),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBeforeDock + 1,
  );

  // Undo/redo for the pipe dock keep the whole branch together.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(windowLayer).toHaveCount(1);
  await expect(
    windowLayer.locator('.nl-pane[data-pane-id="source"]'),
  ).toBeVisible();
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(windowLayer).toHaveCount(0);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="source"]'),
  ).toBeVisible();
});

test("floating the only pane or pipe mounts #empty-hint inside the empty workbench layer below window layers and docking hides it", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  await expect(page.locator("#empty-hint")).toBeVisible();
  const layoutBox = (await page.locator("#layout").boundingBox())!;
  await page.mouse.click(
    layoutBox.x + layoutBox.width * 0.5,
    layoutBox.y + layoutBox.height * 0.4,
  );
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane')).toHaveCount(1);
  await expect(page.locator("#empty-hint")).toBeHidden();
  const shellPaneId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return root.children[0]!;
  });

  // Single pane: Alt+V empties the workbench root and mounts the hint there.
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  await expect.poll(async () => (await windowLayers(page)).length).toBe(1);
  const layer = (await windowLayers(page))[0]!;
  expect((await layoutDoc(page)).activeLayerId).toBe(layer.id);
  const empty = page.locator("#empty-hint");
  await expect(empty).toBeVisible();
  await expect(empty).toContainText("No panes");
  const emptyState = await page.evaluate((layerId) => {
    const hint = document.querySelector<HTMLElement>("#empty-hint")!;
    const parentLayer = hint.closest<HTMLElement>(".nl-layer")!;
    const workbench = document.querySelector<HTMLElement>('.nl-layer[data-layer-id="workbench"]')!;
    const windowEl = document.querySelector<HTMLElement>(
      `.nl-layer[data-layer-id="${layerId}"]`,
    )!;
    const winRect = windowEl.getBoundingClientRect();
    const hit = document.elementFromPoint(
      winRect.left + winRect.width / 2,
      winRect.top + winRect.height / 2,
    );
    return {
      parentLayerId: parentLayer.dataset.layerId,
      parentIsWorkbenchLayer: hint.parentElement === workbench,
      notStageChild: hint.parentElement?.id !== "stage",
      workbenchZ: Number(getComputedStyle(workbench).zIndex),
      windowZ: Number(getComputedStyle(windowEl).zIndex),
      windowAfterWorkbench:
        Array.from(document.querySelectorAll<HTMLElement>(".nl-canvas > .nl-layer")).indexOf(windowEl) >
        Array.from(document.querySelectorAll<HTMLElement>(".nl-canvas > .nl-layer")).indexOf(workbench),
      overlap:
        winRect.left < hint.getBoundingClientRect().right &&
        winRect.right > hint.getBoundingClientRect().left &&
        winRect.top < hint.getBoundingClientRect().bottom &&
        winRect.bottom > hint.getBoundingClientRect().top,
      hitLayerId: hit?.closest<HTMLElement>(".nl-layer")?.dataset.layerId ?? null,
      hitIsWindow: Boolean(hit?.closest(".nl-layer.is-window")),
    };
  }, layer.id);
  expect(emptyState).toEqual({
    parentLayerId: "workbench",
    parentIsWorkbenchLayer: true,
    notStageChild: true,
    workbenchZ: expect.any(Number),
    windowZ: expect.any(Number),
    windowAfterWorkbench: true,
    overlap: true,
    hitLayerId: layer.id,
    hitIsWindow: true,
  });
  expect(emptyState.windowZ).toBeGreaterThan(emptyState.workbenchZ);

  // Docking the window back hides the empty hint and restores the pane.
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(0);
  await expect(page.locator("#empty-hint")).toBeHidden();
  await expect(
    page.locator(`.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="${shellPaneId}"]`),
  ).toBeVisible();

  // Single pipe: wrapping the remaining pane into a pipe and floating the
  // pipe also leaves the workbench root empty and shows the in-layer hint.
  await page.evaluate((paneId) => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "wrap-pane",
      paneId,
      parentId: "root",
      index: 0,
      pipe: {
        kind: "pipe",
        id: "only-pipe",
        flowAxis: "y",
        label: "Only",
        children: [paneId],
      },
    });
    demo.handle.layout.update(demo.history.doc);
  }, shellPaneId);
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { children: string[] }).children),
  ).toEqual(["only-pipe"]);
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("only-pipe"))).toBe(true);
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  await expect(page.locator("#empty-hint")).toBeVisible();
  expect(
    await page.evaluate(() => {
      const hint = document.querySelector<HTMLElement>("#empty-hint")!;
      return hint.parentElement?.getAttribute("data-layer-id") ?? null;
    }),
  ).toBe("workbench");
  const pipeLayer = (await windowLayers(page))[0]!;
  expect(
    (await layoutDoc(page)).layers.find((item) => item.id === pipeLayer.id)?.rootId,
  ).toBe(pipeLayer.rootId);
  expect(
    await page.evaluate((rootId) => {
      const doc = window.__niriDemo.doc();
      return (doc.nodes[rootId] as { children: string[] } | undefined)?.children ?? null;
    }, pipeLayer.rootId),
  ).toEqual(["only-pipe"]);

  // Dock removes the hint again.
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(0);
  await expect(page.locator("#empty-hint")).toBeHidden();
});

test("core rejects minimizing the last interactive live window layer", async ({ page }) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const layer = (await windowLayers(page))[0]!;

  const result = await page.evaluate((layerId) => {
    const demo = window.__niriDemo;
    // Hide workbench while the interactive window keeps the doc valid.
    const hidWorkbench = demo.history.apply({
      type: "set-layer-visible",
      layerId: "workbench",
      visible: false,
    });
    const beforeMinimize = demo.history.doc;
    const minimized = demo.history.apply({
      type: "set-layer-window-state",
      layerId,
      state: "minimized",
    });
    demo.handle.layout.update(demo.history.doc);
    return {
      hidWorkbench,
      minimized,
      sameDoc: demo.history.doc === beforeMinimize,
      activeLayerId: demo.history.doc.activeLayerId,
      window: demo.history.doc.layers.find((item) => item.id === layerId)?.window ?? null,
      layers: demo.history.doc.layers.map((item) => ({
        id: item.id,
        visible: item.visible,
        pointerEvents: item.pointerEvents,
        window: item.window,
      })),
    };
  }, layer.id);
  expect(result.hidWorkbench).toBe(true);
  expect(result.minimized).toBe(false);
  expect(result.sameDoc).toBe(true);
  expect(result.activeLayerId).toBe(layer.id);
  expect(result.window).toEqual(layer.window);
  expect(result.layers.find((item) => item.id === layer.id)?.window).toEqual(layer.window);
  await expect(
    page.locator(`.nl-layer[data-layer-id="${layer.id}"]`),
  ).not.toHaveAttribute("data-layer-minimized", "true");
});

test("reload keeps one owner for a floated pane and docking falls back into the live workbench", async ({
  page,
}) => {
  await open(page);
  const paneCountBefore = await page.evaluate(
    () => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
  );
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const layer = (await windowLayers(page))[0]!;
  await page.waitForTimeout(380);

  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  const restored = await layoutDoc(page);
  const restoredLayer = restored.layers.find((item) => item.id === layer.id);
  expect(restoredLayer).toMatchObject({
    id: layer.id,
    world: layer.world,
    window: layer.window,
    activePaneId: "graph",
  });
  expect(restored.activeLayerId).toBe(layer.id);
  expect(restored.nodes.graph).toBeDefined();
  expect(
    (restored.nodes["pipe-graph"] as { children: string[] }).children,
  ).toEqual(["symbols"]);
  await expect(
    page.locator(`.nl-layer[data-layer-id="${layer.id}"] .nl-pane[data-pane-id="graph"]`),
  ).toHaveCount(1);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toHaveCount(0);

  // Runtime origins are gone after reload: dock uses the fallback live layer
  // instead of the active carrier itself, preserving the pane.
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const docked = await layoutDoc(page);
  expect(docked.layers.map((item) => item.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(docked.activeLayerId).toBe("workbench");
  expect(docked.nodes.graph).toBeDefined();
  expect(docked.nodes["pipe-graph"]).toBeDefined();
  expect(
    Object.values(docked.nodes).filter((node) => node.kind === "pane").length,
  ).toBe(paneCountBefore);
  const graphParentLayer = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.nl-layer .nl-pane[data-pane-id="graph"]');
    return el?.closest<HTMLElement>(".nl-layer")?.dataset.layerId ?? null;
  });
  expect(graphParentLayer).toBe("workbench");
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();
});

test("reset removes window layers and undo restores them", async ({ page }) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const layer = (await windowLayers(page))[0]!;
  await page.locator('#actions button[data-action="reset"]').click();
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(0);
  expect(await windowLayers(page)).toEqual([]);
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();

  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toHaveCount(1);
  await expect(
    page.locator(`.nl-layer[data-layer-id="${layer.id}"] .nl-pane[data-pane-id="graph"]`),
  ).toBeVisible();
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toHaveCount(0);
});

test("clicking empty non-window space adds a pane to the empty workbench while a window layer is active", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  const layoutBox = (await page.locator("#layout").boundingBox())!;
  await page.mouse.click(
    layoutBox.x + layoutBox.width * 0.5,
    layoutBox.y + layoutBox.height * 0.4,
  );
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane')).toHaveCount(1);
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const layer = (await windowLayers(page))[0]!;
  await expect(page.locator("#empty-hint")).toBeVisible();
  expect((await layoutDoc(page)).activeLayerId).toBe(layer.id);
  const windowBox = (await page
    .locator(`.nl-layer[data-layer-id="${layer.id}"]`)
    .boundingBox())!;
  const clickPoint = {
    x: Math.min(layoutBox.x + layoutBox.width - 60, layoutBox.x + layoutBox.width * 0.65),
    y: Math.min(layoutBox.y + layoutBox.height - 60, windowBox.y + windowBox.height + 80),
  };
  expect(
    clickPoint.x < windowBox.x ||
      clickPoint.x > windowBox.x + windowBox.width ||
      clickPoint.y < windowBox.y ||
      clickPoint.y > windowBox.y + windowBox.height,
  ).toBe(true);
  await page.mouse.click(clickPoint.x, clickPoint.y);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return (doc.nodes.root as { children: string[] }).children.length;
      }),
    )
    .toBe(1);
  await expect(page.locator("#empty-hint")).toBeHidden();
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane')).toHaveCount(1);
  await expect(page.locator(`.nl-layer[data-layer-id="${layer.id}"]`)).toHaveCount(1);
  expect(await windowLayers(page)).toHaveLength(1);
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
