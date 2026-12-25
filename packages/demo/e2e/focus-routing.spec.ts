import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function layoutJson(page: Page): Promise<string> {
  return page.evaluate(() => window.__niriDemo.layoutJson());
}

async function windowLayers(page: Page) {
  return page.evaluate(() =>
    window.__niriDemo.doc().layers.filter((layer) => layer.window !== undefined),
  );
}

test("Alt+V window layers stay undoable with Alt+Z / redo shortcuts and restore active window focus", async ({
  page,
}) => {
  await open(page);
  const baselineLayout = await layoutJson(page);
  expect(await windowLayers(page)).toEqual([]);

  await page.locator(".nl-layer.is-active .nl-pane-body").first().click({
    position: { x: 24, y: 20 },
  });
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const layers = await windowLayers(page);
  expect(layers).toHaveLength(1);
  const floatedId = layers[0]!.id;
  const floatedPaneId = layers[0]!.activePaneId!;
  expect(floatedPaneId).toBeTruthy();
  expect(
    await page.evaluate(() => window.__niriDemo.doc().activeLayerId),
  ).toBe(floatedId);
  const floatedLayout = await layoutJson(page);
  expect(floatedLayout).not.toBe(baselineLayout);
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${floatedId}"]`);
  await expect(windowLayer).toBeVisible();
  await expect(windowLayer).toHaveClass(/is-active/);
  await expect(
    windowLayer.locator(`.nl-pane[data-pane-id="${floatedPaneId}"]`),
  ).toHaveClass(/is-active/);
  // Pane DOM focus moved into the new window layer.
  expect(
    await page.evaluate(
      (id) => {
        const layer = document.querySelector(`.nl-layer[data-layer-id="${id}"]`);
        return Boolean(layer && document.activeElement && layer.contains(document.activeElement));
      },
      floatedId,
    ),
  ).toBe(true);

  // Undo/redo use the host's layout history and restore the window layer.
  await page.keyboard.press("Alt+z");
  await expect(windowLayer).toHaveCount(0);
  expect(await windowLayers(page)).toEqual([]);
  expect(await layoutJson(page)).toBe(baselineLayout);
  await expect(page.locator(".nl-floating-root, .nl-floating-window")).toHaveCount(0);

  await page.keyboard.press("Alt+Shift+z");
  await expect(windowLayer).toHaveCount(1);
  const redone = await windowLayers(page);
  expect(redone.map((layer) => layer.id)).toEqual([floatedId]);
  expect(await page.evaluate(() => window.__niriDemo.doc().activeLayerId)).toBe(floatedId);
  await expect(windowLayer).toHaveClass(/is-active/);
  await expect(
    windowLayer.locator(`.nl-pane[data-pane-id="${floatedPaneId}"]`),
  ).toHaveClass(/is-active/);
  expect(await layoutJson(page)).toBe(floatedLayout);

  // Alt+V targets the restored active window layer and docks it back.
  await page.keyboard.press("Alt+v");
  await expect(windowLayer).toHaveCount(0);
  expect(await windowLayers(page)).toEqual([]);
  expect(await layoutJson(page)).toBe(baselineLayout);
});

test("window layer focus routes layout shortcuts and pane close to the active window layer, keeping the background layout intact", async ({
  page,
}) => {
  await open(page);
  // Float the whole pipe-source branch so it has multiple panes.
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("pipe-source"))).toBe(true);
  const layer = (await windowLayers(page))[0]!;
  expect(layer.activePaneId).toBe("source");
  const backgroundBefore = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const workbench = doc.layers.find((item) => item.id === "workbench")!;
    return {
      rootChildren: [...(doc.nodes[workbench.rootId] as { children: string[] }).children],
      activePaneId: workbench.activePaneId,
    };
  });
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await windowLayer.locator('.nl-pane[data-pane-id="source"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  await expect(windowLayer).toHaveClass(/is-active/);

  // Layout add-pane inserts into the active pane's pipe inside the window layer.
  await page.keyboard.press("Alt+t");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return (doc.nodes["pipe-source"] as { children: string[] }).children.length;
      }),
    )
    .toBe(4);
  const addedPaneId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes["pipe-source"] as { children: string[] }).children.find((id) =>
      id.startsWith("shell-"),
    )!;
  });
  expect(addedPaneId).toBeTruthy();
  expect(
    await page.evaluate((rootId) => {
      const doc = window.__niriDemo.doc();
      const root = doc.nodes[rootId] as { children: string[] };
      return root.children;
    }, layer.rootId),
  ).toEqual(["pipe-source"]);
  // Undo removes the inserted pane from the window layer only.
  await page.keyboard.press("Alt+z");
  await expect
    .poll(() =>
      page.evaluate((id) => Boolean(window.__niriDemo.doc().nodes[id]), addedPaneId),
    )
    .toBe(false);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return (doc.nodes["pipe-source"] as { children: string[] }).children;
    }),
  ).toEqual(["source", "diagnostics", "imports"]);

  // Re-focus source and close the active pane inside the window layer.
  await windowLayer.locator('.nl-pane[data-pane-id="source"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  await page.keyboard.press("Alt+q");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__niriDemo.doc().nodes.source)))
    .toBe(false);
  const afterClose = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const workbench = doc.layers.find((item) => item.id === "workbench")!;
    return {
      layers: doc.layers.map((item) => item.id),
      rootChildren: [...(doc.nodes[workbench.rootId] as { children: string[] }).children],
      activeLayerId: doc.activeLayerId,
      activePaneId: doc.layers.find((item) => item.window)?.activePaneId ?? null,
      pipeChildren: (doc.nodes["pipe-source"] as { children: string[] }).children,
    };
  });
  expect(afterClose.layers).toContain(layer.id);
  expect(afterClose.activeLayerId).toBe(layer.id);
  expect(afterClose.pipeChildren).toEqual(["diagnostics", "imports"]);
  expect(afterClose.activePaneId).toBeTruthy();
  expect(afterClose.activePaneId).not.toBe("source");
  // Background workbench root/active pane were not mutated by window-layer actions.
  expect(afterClose.rootChildren).toEqual(backgroundBefore.rootChildren);
  expect(afterClose.rootChildren).not.toContain("pipe-source");

  // Undo restores source inside the window layer, not the background.
  await page.keyboard.press("Alt+z");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__niriDemo.doc().nodes.source)))
    .toBe(true);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return (doc.nodes["pipe-source"] as { children: string[] }).children;
    }),
  ).toEqual(["source", "diagnostics", "imports"]);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return (doc.nodes.root as { children: string[] }).children;
    }),
  ).toEqual(backgroundBefore.rootChildren);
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
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(0);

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
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();
  expect(await layoutJson(page)).toBe(beforeHelp);
  expect(await layoutJson(page)).not.toBe(baselineLayout);
});

test("rebound close shortcut and global add/undo target the active window pane, not the background pane", async ({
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

  await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  const backgroundPaneId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId ?? "";
  });
  expect(backgroundPaneId).toBe("symbols");
  await page.evaluate(() => window.__niriDemo.toggleFloating("pipe-source"));
  const layer = (await windowLayers(page))[0]!;
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await windowLayer.locator('.nl-pane[data-pane-id="source"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().activeLayerId))
    .toBe(layer.id);
  // Background active pane stays intact on workbench.
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return doc.layers.find((layer) => layer.id === "workbench")?.activePaneId ?? null;
    }),
  ).toBe(backgroundPaneId);

  await page.keyboard.press("Control+Alt+c");
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__niriDemo.doc().nodes.source)))
    .toBe(false);
  expect(
    await page.evaluate((id) => Boolean(window.__niriDemo.doc().nodes[id]), backgroundPaneId),
  ).toBe(true);
  expect(
    await page.evaluate(() => window.__niriDemo.doc().layers.some((item) => item.window !== undefined)),
  ).toBe(true);
  const pipeChildren = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes["pipe-source"] as { children: string[] }).children;
  });
  expect(pipeChildren).toEqual(["diagnostics", "imports"]);
  // Old default key is not active after rebinding; background pane survives.
  await page.keyboard.press("Alt+q");
  await page.waitForTimeout(60);
  expect(
    await page.evaluate((id) => Boolean(window.__niriDemo.doc().nodes[id]), backgroundPaneId),
  ).toBe(true);

  // A global layout add action inserts inside the window layer.
  await windowLayer.locator('.nl-pane[data-pane-id="diagnostics"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  const entriesBeforeAdd = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await page.keyboard.press("Alt+t");
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.history.entries.length))
    .toBe(entriesBeforeAdd + 1);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return (doc.nodes["pipe-source"] as { children: string[] }).children.length;
    }),
  ).toBe(3);
  expect(
    await page.evaluate((layerId) => {
      const doc = window.__niriDemo.doc();
      const layer = doc.layers.find((item) => item.id === layerId)!;
      return (doc.nodes[layer.rootId] as { children: string[] }).children;
    }, layer.id),
  ).toEqual(["pipe-source"]);
});

test("Help restores window pane focus without stealing the background active pane", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  await page.keyboard.press("Alt+v");
  const layer = (await windowLayers(page))[0]!;
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await expect(windowLayer).toHaveCount(1);
  await windowLayer.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  await expect(windowLayer).toHaveClass(/is-active/);
  const baselineLayout = await layoutJson(page);
  const baselineLayers = await windowLayers(page);
  const backgroundActive = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((item) => item.id === "workbench")?.activePaneId ?? null;
  });
  expect(backgroundActive).not.toBe("graph");
  const focusInsideWindow = () =>
    page.evaluate(
      (id) => {
        const layer = document.querySelector(`.nl-layer[data-layer-id="${id}"]`);
        const active = document.activeElement;
        return Boolean(layer && active && layer.contains(active));
      },
      layer.id,
    );
  expect(await focusInsideWindow()).toBe(true);

  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();

  expect(await layoutJson(page)).toBe(baselineLayout);
  expect((await windowLayers(page)).map((item) => item.id)).toEqual(
    baselineLayers.map((item) => item.id),
  );
  expect(await page.evaluate(() => window.__niriDemo.doc().activeLayerId)).toBe(layer.id);
  await expect(windowLayer).toHaveClass(/is-active/);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return doc.layers.find((item) => item.id === "workbench")?.activePaneId ?? null;
    }),
  ).toBe(backgroundActive);
  expect(await focusInsideWindow()).toBe(true);
});

test("layers panel and active window layer share the screen without shortcut or pointer leaks", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 20 },
  });
  await page.keyboard.press("Alt+v");
  const layer = (await windowLayers(page))[0]!;
  await page.keyboard.press("Alt+Shift+L");
  const panel = page.locator("#layers");
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("role", "region");
  const windowRow = panel.locator(`.layer-row[data-layer-id="${layer.id}"]`);
  await expect(windowRow).toHaveCount(1);
  await expect(windowRow).toHaveAttribute("data-window", "true");
  await expect(windowRow.locator(".layer-badge-window")).toHaveCount(1);
  await expect(windowRow.locator(".layer-select")).toHaveAttribute("aria-pressed", "true");

  const before = await layoutJson(page);
  const docBefore = await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  // Panel keyboard focus claims all layout/demo shortcuts except the panel toggle.
  await windowRow.locator(".layer-select").focus();
  for (const key of ["Alt+t", "Alt+q", "Alt+v", "Alt+z", "Alt+ArrowLeft"]) {
    await page.keyboard.press(key);
  }
  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()))).toBe(docBefore);
  expect(await layoutJson(page)).toBe(before);
  await expect(panel).toBeVisible();
  await expect(
    page.locator(`.nl-layer[data-layer-id="${layer.id}"]`),
  ).toHaveCount(1);

  // Roving keyboard navigation stays inside the panel and updates selection ARIA.
  await page.keyboard.press("Home");
  await expect(panel.locator(".layer-row").first().locator(".layer-select")).toBeFocused();
  await expect(
    panel.locator(".layer-row").first().locator(".layer-select"),
  ).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#layers")))).toBe(true);

  // Pointer clicks on the panel header do not drag the window underneath.
  const head = panel.locator(".layer-panel-head");
  const headBox = (await head.boundingBox())!;
  const worldBefore = await page.evaluate(
    (id) => window.__niriDemo.doc().layers.find((item) => item.id === id)?.world ?? null,
    layer.id,
  );
  await page.mouse.move(headBox.x + 40, headBox.y + headBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(headBox.x + 80, headBox.y + headBox.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  expect(
    await page.evaluate(
      (id) => window.__niriDemo.doc().layers.find((item) => item.id === id)?.world ?? null,
      layer.id,
    ),
  ).toEqual(worldBefore);
  expect(await layoutJson(page)).toBe(before);
});

test("Escape keeps settings ownership, respects host-first/explicit exclusive and leaves active window layer intact", async ({
  page,
}) => {
  await open(page);
  const rootLabel = page.locator(
    '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await rootLabel.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();

  await page.evaluate(() => window.__niriDemo.toggleFloating("graph"));
  const layer = (await windowLayers(page))[0]!;
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layer.id}"]`);
  await expect(windowLayer).toHaveClass(/is-active/);
  const reopenSettings = async () => {
    await page.evaluate(() => window.__niriDemo.handle.overlays.openPipeSettings("root"));
    await expect(settings).toBeVisible();
  };
  await reopenSettings();

  // With layout priority, Escape from a toolbar control closes the open
  // settings sheet without touching the active window layer.
  await page.locator('#actions button[data-action="theme"]').focus();
  const beforeLayout = await layoutJson(page);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(windowLayer).toHaveClass(/is-active/);
  expect(await page.evaluate(() => window.__niriDemo.doc().activeLayerId)).toBe(layer.id);
  expect(await layoutJson(page)).toBe(beforeLayout);

  // Host-first blocks the global fallback for focus outside the layout.
  await reopenSettings();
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
  await reopenSettings();
  await page.locator(`.nl-layer[data-layer-id="${layer.id}"] .nl-pane-header`).first().focus();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#layout")).toHaveAttribute("data-input-exclusive", "true");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator("#layout")).not.toHaveAttribute("data-input-exclusive");
});
