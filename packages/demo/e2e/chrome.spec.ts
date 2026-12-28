import { expect, test, type Page } from "@playwright/test";
import { clearLayout, replaceShellCode, useDesktopCodeMirrorKeys } from "./helpers.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(250);
  // Keep the boot-time mobile pointer default while letting lazy CodeMirror
  // mount with desktop key handling.
  await useDesktopCodeMirrorKeys(page);
}

async function openRootSettings(page: Page) {
  const label = page.locator(
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await label.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  return settings;
}

test("root settings is an embedded vertical tabs pipe (tabs / keys / import json) and hosts the Layers stage HUD", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  const embed = settings.locator(".nl-pipe-settings-embed");
  await expect(embed).toHaveAttribute("data-flow", "y");
  await expect(embed).toHaveAttribute("data-flow-mode", "scroll");
  await expect(embed).toHaveAttribute("data-protected", "true");
  await expect(embed).not.toHaveAttribute("data-node-id");
  const innerPipe = embed.locator(".nl-pipe-settings-pipe");
  await expect(innerPipe).toHaveAttribute("data-flow", "y");
  await expect(innerPipe).toHaveAttribute("data-protected", "true");
  await expect(innerPipe).toHaveAttribute("data-node-id", "_settings");
  // The inner vertical pipe defaults to a fixed 720px reading width and stays
  // horizontally centered; narrow viewports cap it to the root width.
  const centered = await page.evaluate(() => {
    const stage = document.querySelector(".nl-pipe-settings-embed") as HTMLElement;
    const wrap = document.querySelector(".nl-settings-inner-wrap") as HTMLElement;
    const stageRect = stage.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    return {
      width: wrapRect.width,
      ratio: wrapRect.width / stageRect.width,
      leftGap: wrapRect.left - stageRect.left,
      rightGap: stageRect.right - wrapRect.right,
    };
  });
  expect(Math.abs(centered.width - 720)).toBeLessThan(2);
  expect(Math.abs(centered.leftGap - centered.rightGap)).toBeLessThan(3);
  await expect(settings.locator("[data-settings-embed-tab]")).toHaveText([
    "tabs",
    "layers",
    "preferences",
    "history",
    "keys",
    "import json",
  ]);
  // The settings tabs are protected runtime panes (fit-content height)
  // stacked/scrollable in a normal vertical pipe: all visible at once.
  const settingsPanes = settings.locator(".nl-settings-pane");
  await expect(settingsPanes).toHaveCount(6);
  for (const id of ["tabs", "layers", "fields", "history", "keys", "import"]) {
    await expect(settings.locator(`.nl-settings-pane[data-settings-panel="${id}"]`)).toBeVisible();
  }
  await expect(settings.locator(".nl-settings-splitter")).toHaveCount(6);
  await expect(settings.locator(".nl-settings-pane.is-tab-hidden")).toHaveCount(0);
  const hiddenPaneCount = await settingsPanes.evaluateAll((panes) =>
    panes.map((pane) => ({
      protected: pane.getAttribute("data-protected"),
      nodeId: pane.getAttribute("data-node-id"),
    })),
  );
  expect(hiddenPaneCount).toHaveLength(6);
  for (const pane of hiddenPaneCount) {
    expect(pane).toEqual({ protected: "true", nodeId: null });
  }
  await expect(settings.locator('[data-settings-action="closeAll"]')).toHaveCount(1);

  // Runtime settings tabs cannot be dragged out / into another pipe, and the
  // embedded settings pipe is not a doc node that can be dissolved.
  const beforeDrag = await page.evaluate(() => window.__niriDemo.serialize());
  const keyTab = settings.locator('[data-settings-embed-tab="keys"]');
  const keyBox = (await keyTab.boundingBox())!;
  await page.mouse.move(keyBox.x + keyBox.width / 2, keyBox.y + keyBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(keyBox.x + 110, keyBox.y + 140, { steps: 6 });
  await page.mouse.up();
  await expect(settings).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDrag);
  expect(
    await page.evaluate(() =>
      (window.__niriDemo.history as unknown as { apply: (command: unknown) => boolean }).apply({
        type: "dissolvePipe",
        pipeId: "keys",
      }),
    ),
  ).toBe(false);

  await keyTab.click();
  await expect(settings.locator('[data-settings-panel="keys"]')).toBeVisible();
  const embedBodyLocator = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body");
  await expect
    .poll(() => embedBodyLocator.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(100);
  await expect(settings.locator("#shortcuts-list .shortcut-row").first()).toBeVisible();
  await expect(settings.locator("#shortcuts-search")).toBeVisible();
  const embedBody = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body");
  await expect(embedBody).toHaveAttribute("data-flow", "y");
  await expect
    .poll(() => embedBody.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(120);
  const rowBox = (await settings.locator(".shortcut-row").first().boundingBox())!;
  await page.mouse.move(rowBox.x + 60, rowBox.y + rowBox.height / 2);
  await page.mouse.wheel(0, 260);
  await expect.poll(() => embedBody.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
  // The embedded strip stays fixed while its body scrolls (same pipe layout).
  await expect(settings.locator(".nl-pipe-settings-pipe > .nl-pipe-strip")).toBeVisible();

  await settings.locator('[data-settings-embed-tab="import"]').click();
  await expect(settings.locator("#import-text")).toBeVisible();
  await expect(settings.locator("#import-cancel")).toHaveCount(0);
  const importFit = await page.evaluate(() => {
    const pane = document.querySelector('.nl-settings-pane[data-settings-panel="import"]') as HTMLElement;
    const body = document.querySelector(".nl-pipe-settings-embed > .nl-pipe-body") as HTMLElement;
    const apply = document.querySelector("#import-apply") as HTMLElement;
    const style = getComputedStyle(apply);
    return {
      paneHeight: pane.getBoundingClientRect().height,
      bodyHeight: body.getBoundingClientRect().height,
      paneVisible: getComputedStyle(pane).display !== "none",
      applyColor: style.color,
      applyBg: style.backgroundColor,
      applyTokenFg: style.getPropertyValue("--btn-primary-fg").trim(),
      applyTokenBg: style.getPropertyValue("--btn-primary-bg").trim(),
      headerText: pane.querySelector(".nl-pane-header .nl-pane-title")?.textContent,
    };
  });
  // Import pane is fit-content (smaller than the max body viewport), protected,
  // titled like a pane, and the primary button has readable contrast.
  expect(importFit.paneHeight).toBeLessThan(importFit.bodyHeight + 1);
  expect(importFit.paneVisible).toBe(true);
  expect(importFit.headerText).toBe("import json");
  expect(importFit.applyTokenFg).toMatch(/^(oklch|lab)\(/);
  expect(importFit.applyTokenBg).toMatch(/^(oklch|lab)\(/);
  expect(importFit.applyColor).not.toBe(importFit.applyBg);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  const reopened = await openRootSettings(page);
  // Root settings remembers its scroll position; the last section (import)
  // was at the bottom, so reopening restores that scroll and scroll-spy marks
  // the corresponding section active.
  await expect(reopened.locator('[data-settings-embed-tab="import"]')).toHaveClass(/is-active/);
  await expect(reopened.locator('[data-host-settings-action="layers"]')).toHaveText("Layers");
  await reopened.locator('[data-host-settings-action="layers"]').click();
  const layers = page.locator("#layers");
  await expect(layers).toBeVisible();
  expect(await page.evaluate(() => {
    const panel = document.querySelector("#layers") as HTMLElement;
    const stage = document.querySelector("#stage") as HTMLElement;
    const layer = document.querySelector(".nl-layer") as HTMLElement;
    return {
      parentIsStage: panel.parentElement === stage,
      insideRoot: panel.closest(".nl-root") !== null,
      insideLayout: panel.closest("#layout") !== null,
      panelZ: Number(getComputedStyle(panel).zIndex),
      layerZ: Number(getComputedStyle(layer).zIndex),
    };
  })).toMatchObject({
    parentIsStage: true,
    insideRoot: false,
    insideLayout: false,
    panelZ: expect.any(Number),
  });
  expect(await page.evaluate(() => {
    const panel = Number(getComputedStyle(document.querySelector("#layers") as HTMLElement).zIndex);
    const layer = Number(getComputedStyle(document.querySelector(".nl-layer") as HTMLElement).zIndex);
    return panel > layer;
  })).toBe(true);
});

test("NO PANES: clicking empty layout space adds a pane and active border is not clipped", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  await expect(page.locator("#empty-hint")).toBeVisible();
  await expect(page.locator(".nl-layer.is-active .nl-pane")).toHaveCount(0);

  const layout = page.locator("#layout");
  // Empty layout never becomes a scroll container (transformed hidden layers
  // must not create overflow panning on #layout).
  expect(
    await page.evaluate(() => {
      const el = document.querySelector("#layout") as HTMLElement;
      const before = { top: el.scrollTop, left: el.scrollLeft, overflow: getComputedStyle(el).overflow };
      el.scrollTop = 300;
      el.scrollLeft = 300;
      return { ...before, topAfter: el.scrollTop, leftAfter: el.scrollLeft };
    }),
  ).toMatchObject({ top: 0, left: 0, overflow: "clip", topAfter: 0, leftAfter: 0 });
  // Opening root settings on an empty layout hides the NO PANES helper beneath.
  const rootLabel = page.locator(
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await rootLabel.click();
  await expect(page.locator(".nl-pipe-settings")).toBeVisible();
  await expect(page.locator("#empty-hint")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(0);
  await expect(page.locator("#empty-hint")).toBeVisible();

  const box = (await layout.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect(page.locator(".nl-layer.is-active .nl-pane").first()).toBeVisible();
  await page.waitForTimeout(200);
  await expect(page.locator("#empty-hint")).toBeHidden();

  const clearance = await page.evaluate(() => {
    const pane = document.querySelector(".nl-pane.is-active") as HTMLElement;
    const body = pane.closest(".nl-pipe")!.querySelector(":scope > .nl-pipe-body") as HTMLElement;
    const p = pane.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    const root = document.querySelector(".nl-root") as HTMLElement;
    const activeWidth =
      Number.parseFloat(getComputedStyle(root).getPropertyValue("--layout-active-border-width")) || 3;
    return {
      activeWidth,
      left: p.left - b.left,
      top: p.top - b.top,
      right: b.right - p.right,
      bottom: b.bottom - p.bottom,
    };
  });
  expect(clearance.left).toBeGreaterThanOrEqual(clearance.activeWidth);
  expect(clearance.top).toBeGreaterThanOrEqual(clearance.activeWidth);
  expect(clearance.right).toBeGreaterThanOrEqual(clearance.activeWidth);
  expect(clearance.bottom).toBeGreaterThanOrEqual(clearance.activeWidth);
});

test("pipe names and pane titles preserve their case and JS shell closeChildren clears the root", async ({ page }) => {
  await open(page);
  const paneTitle = page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-title');
  await expect(paneTitle).toHaveText("graph · call graph");
  expect(await paneTitle.evaluate((node) => getComputedStyle(node).textTransform)).toBe("none");
  const label = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  page.once("dialog", (dialog) => void dialog.accept("MixedCase"));
  await label.click();
  const settings = page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings');
  await settings.locator('[data-settings-action="rename"]').click();
  await expect(label).toHaveText("MixedCase");
  await expect(settings.locator(".nl-pipe-settings-title")).toHaveText("MixedCase");
  expect(await label.evaluate((node) => getComputedStyle(node).textTransform)).toBe("none");
  expect(
    await settings.locator(".nl-pipe-settings-title").evaluate((node) => getComputedStyle(node).textTransform),
  ).toBe("none");
  await label.click();

  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell).toBeVisible();
  await replaceShellCode(page, shell, "niri.pipe.closeChildren();");
  await shell.locator(".nl-shell-run").click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
        const root = layer ? doc.nodes[layer.rootId] : undefined;
        return root?.kind === "pipe" ? root.children.length : -1;
      }),
    )
    .toBe(0);
  await expect(page.locator("#empty-hint")).toBeVisible();
});

test("strip tab/label text and primary buttons have enough line box for descenders", async ({
  page,
}) => {
  await open(page);
  const metrics = await page.evaluate(() => {
    const read = (selector: string) => {
      const el = document.querySelector(selector) as HTMLElement;
      const style = getComputedStyle(el);
      return {
        fontSize: Number.parseFloat(style.fontSize),
        lineHeight: Number.parseFloat(style.lineHeight),
        overflow: style.overflow,
      };
    };
    return {
      label: read('.nl-pipe[data-node-id="root"] .nl-pipe-strip-label'),
      chip: read('.nl-pipe-strip-tab'),
      chipText: read('.nl-pipe-strip-tab-text'),
      title: read('.nl-pane-title'),
    };
  });
  for (const metric of Object.values(metrics)) {
    expect(metric.lineHeight).toBeGreaterThanOrEqual(metric.fontSize * 1.25);
  }
});


test("settings vertical pipe panes support resize + reorder inside only, without touching the doc", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  const beforeDoc = await page.evaluate(() => window.__niriDemo.serialize());
  const tabsPane = settings.locator('.nl-settings-pane[data-settings-panel="tabs"]');

  // Resize the first settings pane by dragging its splitter down.
  const tabsHeight0 = (await tabsPane.boundingBox())!.height;
  const tabsSplitter = settings.locator('.nl-settings-splitter[data-settings-splitter="tabs"]');
  await tabsSplitter.scrollIntoViewIfNeeded();
  await page.waitForTimeout(80);
  const splitterBox = (await tabsSplitter.boundingBox())!;
  await page.mouse.move(splitterBox.x + 60, splitterBox.y + splitterBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(splitterBox.x + 60, splitterBox.y + splitterBox.height / 2 - 42, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  const tabsHeight1 = (await tabsPane.boundingBox())!.height;
  expect(tabsHeight1).toBeLessThan(tabsHeight0 - 25);
  await expect(tabsPane).toHaveAttribute("data-settings-resized", "true");
  // Settings content has no max-height/internal scroll: panes stay natural
  // fit-content and the whole tab tree is shown.
  expect(await tabsPane.evaluate((node) => getComputedStyle(node).maxHeight)).toBe("none");
  expect(
    await tabsPane.locator(".nl-pipe-settings-list").evaluate((node) => ({
      maxHeight: getComputedStyle(node).maxHeight,
      overflow: getComputedStyle(node).overflow,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    })),
  ).toMatchObject({ maxHeight: "none", overflow: "visible" });
  const listMetrics = await tabsPane.locator(".nl-pipe-settings-list").evaluate((node) => ({
    clientHeight: node.clientHeight,
    scrollHeight: node.scrollHeight,
  }));
  expect(listMetrics.scrollHeight).toBeLessThanOrEqual(listMetrics.clientHeight + 1);
  // Double-click the splitter resets that pane to fit-content.
  await tabsSplitter.scrollIntoViewIfNeeded();
  await tabsSplitter.dblclick();
  await page.waitForTimeout(100);
  expect(Math.abs((await tabsPane.boundingBox())!.height - tabsHeight0)).toBeLessThan(2);

  // Drag the keys chip above the tabs pane: reorders runtime panes + chips.
  await settings
    .locator(".nl-pipe-settings-pipe > .nl-pipe-body")
    .evaluate((node) => { node.scrollTop = 0; });
  await page.waitForTimeout(80);
  const keysChip = settings.locator('[data-settings-embed-tab="keys"]');
  const chipBox = (await keysChip.boundingBox())!;
  const bodyBox = (await settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body").boundingBox())!;
  await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(chipBox.x + 40, bodyBox.y + 24, { steps: 10 });
  // Same drag ghost/threshold feedback as document title/chip drags, plus the
  // mirrored insertion line in the settings tab strip.
  await expect(page.locator(".nl-drag-ghost")).toHaveText("keys");
  await expect(settings.locator('[data-settings-drop="before"]')).toHaveCount(1);
  await expect(settings.locator(".nl-pipe-settings-embed .nl-drop-line")).toHaveCount(1);
  await page.mouse.up();
  await page.waitForTimeout(140);
  const order = await page.evaluate(() => {
    const embed = document.querySelector(".nl-pipe-settings-embed") as HTMLElement;
    return {
      panes: Array.from(embed.querySelectorAll<HTMLElement>(".nl-settings-pane")).map(
        (pane) => pane.dataset.settingsPanel,
      ),
      chips: Array.from(embed.querySelectorAll<HTMLElement>("[data-settings-embed-tab]")).map(
        (chip) => chip.dataset.settingsEmbedTab,
      ),
    };
  });
  expect(order.panes).toEqual(["keys", "tabs", "layers", "fields", "history", "import"]);
  expect(order.chips).toEqual(["keys", "tabs", "layers", "fields", "history", "import"]);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDoc);

  // Dragging a settings chip outside the embedded body cancels (no detach, no
  // nested pipe, no doc mutation).
  const importChip = settings.locator('[data-settings-embed-tab="import"]');
  const ib = (await importChip.boundingBox())!;
  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 20, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const afterOutside = await page.evaluate(() => {
    const embed = document.querySelector(".nl-pipe-settings-embed") as HTMLElement;
    return {
      panes: Array.from(embed.querySelectorAll<HTMLElement>(".nl-settings-pane")).map(
        (pane) => pane.dataset.settingsPanel,
      ),
      pipes: Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pipe").length,
      doc: window.__niriDemo.serialize(),
    };
  });
  expect(afterOutside.panes).toEqual(["keys", "tabs", "layers", "fields", "history", "import"]);
  expect(afterOutside.pipes).toBe(13);
  expect(afterOutside.doc).toBe(beforeDoc);

  // Dragging a settings pane's title bar outside the settings pipe cancels the
  // same way (ghost exists while dragging, but no drop mark and no reorder).
  const keysPane = settings.locator('.nl-settings-pane[data-settings-panel="keys"]');
  const keysHeader = keysPane.locator(":scope > .nl-pane-header");
  await keysHeader.scrollIntoViewIfNeeded();
  await page.waitForTimeout(60);
  const headerBox = (await keysHeader.boundingBox())!;
  await page.mouse.move(headerBox.x + 60, headerBox.y + headerBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 20, { steps: 8 });
  await expect(page.locator(".nl-drag-ghost")).toHaveText("keys");
  await expect(settings.locator("[data-settings-drop]")).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(120);
  const afterHeaderOutside = await page.evaluate(() => {
    const embed = document.querySelector(".nl-pipe-settings-embed") as HTMLElement;
    return {
      panes: Array.from(embed.querySelectorAll<HTMLElement>(".nl-settings-pane")).map(
        (pane) => pane.dataset.settingsPanel,
      ),
      ghosts: document.querySelectorAll(".nl-drag-ghost").length,
      doc: window.__niriDemo.serialize(),
    };
  });
  expect(afterHeaderOutside.panes).toEqual(["keys", "tabs", "layers", "fields", "history", "import"]);
  expect(afterHeaderOutside.ghosts).toBe(0);
  expect(afterHeaderOutside.doc).toBe(beforeDoc);
});

test("settings tabs bar chip reorder mirrors regular pipe strips: insertion line, strip highlight, no detach", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  const beforeDoc = await page.evaluate(() => window.__niriDemo.serialize());
  const chipOrder = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-settings-embed-tab]')).map(
        (chip) => chip.dataset.settingsEmbedTab,
      ),
    );
  const paneOrder = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('.nl-settings-pane[data-settings-panel]')).map(
        (pane) => pane.dataset.settingsPanel,
      ),
    );
  expect(await chipOrder()).toEqual(["tabs", "layers", "fields", "history", "keys", "import"]);

  const importChip = settings.locator('[data-settings-embed-tab="import"]');
  const tabsChip = settings.locator('[data-settings-embed-tab="tabs"]');
  const importBox = (await importChip.boundingBox())!;
  const tabsBox = (await tabsChip.boundingBox())!;
  await page.mouse.move(importBox.x + importBox.width / 2, importBox.y + importBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(importBox.x + importBox.width / 2 - 12, importBox.y + importBox.height / 2 + 4, {
    steps: 3,
  });
  // Between the first and second tabs: same chip midpoint rule as normal pipe
  // strips, with the accent insertion line in the tab track and the strip
  // highlighted as a drop target.
  await page.mouse.move(tabsBox.x + tabsBox.width + 2, tabsBox.y + tabsBox.height / 2, {
    steps: 8,
  });
  const line = settings.locator(".nl-pipe-settings-embed .nl-drop-line");
  await expect(line).toHaveCount(1);
  await expect(settings.locator(".nl-pipe-settings-embed .nl-pipe-strip")).toHaveClass(/is-drop-target/);
  await expect(importChip).toHaveClass(/is-settings-drag-source/);
  await expect(page.locator(".nl-drag-ghost")).toHaveText("import json");
  await expect(settings.locator("[data-settings-drop]")).toHaveCount(0);
  await page.waitForTimeout(140);
  const lineMetrics = await line.evaluate((el) => {
    const tabs = document.querySelector(".nl-pipe-settings-embed .nl-pipe-strip-tabs") as HTMLElement;
    const layersTab = document.querySelector('[data-settings-embed-tab="layers"]') as HTMLElement;
    const rect = el.getBoundingClientRect();
    return {
      transform: (el as HTMLElement).style.transform,
      tabsLeft: tabs.getBoundingClientRect().left,
      lineX: rect.left - tabs.getBoundingClientRect().left + tabs.scrollLeft,
      fieldsLeft: layersTab.offsetLeft,
      lineWidth: rect.width,
      lineHeight: rect.height,
    };
  });
  expect(lineMetrics.transform).toContain("translateX");
  expect(lineMetrics.lineX).toBeCloseTo(lineMetrics.fieldsLeft - 1, 0);
  expect(lineMetrics.lineWidth).toBeGreaterThan(1);
  expect(lineMetrics.lineHeight).toBeGreaterThan(10);
  await page.mouse.up();
  await page.waitForTimeout(180);
  await expect(settings.locator(".nl-drop-line")).toHaveCount(0);
  await expect(settings.locator(".nl-pipe-settings-embed .nl-pipe-strip")).not.toHaveClass(/is-drop-target/);
  expect(await chipOrder()).toEqual(["tabs", "import", "layers", "fields", "history", "keys"]);
  expect(await paneOrder()).toEqual(["tabs", "import", "layers", "fields", "history", "keys"]);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDoc);

  // Drag outside the embedded settings pipe cancels: no insertion line, no
  // ungroup/detach, no doc mutation or reorder.
  const keysChip = settings.locator('[data-settings-embed-tab="keys"]');
  const keysBox = (await keysChip.boundingBox())!;
  await page.mouse.move(keysBox.x + keysBox.width / 2, keysBox.y + keysBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(keysBox.x + keysBox.width / 2 - 12, keysBox.y + keysBox.height / 2 + 4, {
    steps: 3,
  });
  await page.mouse.move(24, 24, { steps: 8 });
  await expect(settings.locator(".nl-drop-line")).toHaveCount(0);
  await expect(settings.locator(".nl-pipe-settings-embed .nl-pipe-strip")).not.toHaveClass(/is-drop-target/);
  await expect(page.locator(".nl-drag-ghost")).toBeVisible();
  await page.mouse.up();
  await page.waitForTimeout(160);
  expect(await chipOrder()).toEqual(["tabs", "import", "layers", "fields", "history", "keys"]);
  expect(await paneOrder()).toEqual(["tabs", "import", "layers", "fields", "history", "keys"]);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDoc);
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(1);
});

test("settings inner vertical pipe is centered, resizable by its edge handles, and double-click resets", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  const beforeDoc = await page.evaluate(() => window.__niriDemo.serialize());
  const geometry = () =>
    page.evaluate(() => {
      const stage = document.querySelector(".nl-pipe-settings-embed") as HTMLElement;
      const wrap = document.querySelector(".nl-settings-inner-wrap") as HTMLElement;
      const stageRect = stage.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      return {
        width: wrapRect.width,
        stage: stageRect.width,
        ratio: wrapRect.width / stageRect.width,
        leftGap: wrapRect.left - stageRect.left,
        rightGap: stageRect.right - wrapRect.right,
      };
    });
  const initial = await geometry();
  expect(Math.abs(initial.width - 720)).toBeLessThan(2);
  expect(Math.abs(initial.leftGap - initial.rightGap)).toBeLessThan(3);

  const rightHandle = settings.locator('[data-settings-width-handle="right"]');
  const handleBox = (await rightHandle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 110, handleBox.y + handleBox.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  await page.waitForTimeout(60);
  const wider = await geometry();
  expect(wider.width).toBeGreaterThan(initial.width + 150);
  expect(Math.abs(wider.leftGap - wider.rightGap)).toBeLessThan(3);

  // Left handle shrinks symmetrically while keeping the pipe centered.
  const leftHandle = settings.locator('[data-settings-width-handle="left"]');
  const leftBox = (await leftHandle.boundingBox())!;
  await page.mouse.move(leftBox.x + leftBox.width / 2, leftBox.y + leftBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(leftBox.x + leftBox.width / 2 + 60, leftBox.y + leftBox.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  await page.waitForTimeout(60);
  const narrower = await geometry();
  expect(narrower.width).toBeLessThan(wider.width - 80);
  expect(Math.abs(narrower.leftGap - narrower.rightGap)).toBeLessThan(3);

  // Double-click resets the explicit width back to the 720px default.
  await rightHandle.dblclick();
  await page.waitForTimeout(60);
  const reset = await geometry();
  expect(Math.abs(reset.width - 720)).toBeLessThan(2);
  expect(Math.abs(reset.leftGap - reset.rightGap)).toBeLessThan(3);

  // Root maxLength caps the settings pipe width (also centered).
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "setPipeTraits", pipeId: "root", patches: [{ trait: "maxLength", value: "500px" }] });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(100);
  const capped = await geometry();
  expect(Math.abs(capped.width - 500)).toBeLessThan(2);
  expect(Math.abs(capped.leftGap - capped.rightGap)).toBeLessThan(3);

  // Narrow/phone viewport: 100% root maxLength -> settings fill the available width.
  // Undo restores the original root without an explicit maxLength property.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.undo();
    demo.handle.layout.update(demo.history.doc);
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForTimeout(180);
  const narrow = await geometry();
  expect(narrow.ratio).toBeGreaterThan(0.97);
  expect(Math.abs(narrow.leftGap - narrow.rightGap)).toBeLessThan(3);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDoc);
});

test("root fields form uses native controls, validates maxLength/datalist, and its traits are inherited by new pipes", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  await expect(settings.locator('[data-settings-embed-tab="fields"]')).toHaveText("preferences");
  const form = settings.locator(".nl-pipe-settings-form");
  await expect(form).toHaveCount(1);
  expect(await form.evaluate((node) => node.tagName)).toBe("FORM");
  // Single flat inheritable form: zero fieldset/legend/[data-settings-section]
  // wrappers; label/color and all 16 traits render in one form.
  await expect(settings.locator("fieldset")).toHaveCount(0);
  await expect(settings.locator("[data-settings-section]")).toHaveCount(0);
  await expect(form.locator("[data-settings-field]")).toHaveCount(48);
  for (const key of [
    "flow",
    "gap",
    "autoCloseEmpty",
    "stripPosition",
    "maxLength",
    "defaultLength",
    "minLength",
    "newPaneType",
    "resizeMode",
    "titleDoubleClick",
    "singleTabsBar",
    "dragOutPopout",
    "dragBackend",
    "doubleClickInterval",
    "longPressDuration",
    "inputPriorityShortcuts",
    "inputPriorityGestures",
  ]) {
    expect(await settings.locator(`[data-settings-field="${key}"]`).count()).toBeGreaterThan(0);
  }
  await expect(settings.locator('form [data-settings-field="label"]')).toHaveCount(1);
  // Field enums are one-click radio groups; input-priority lists are ordered
  // permutation <select>s (one per input channel).
  await expect(settings.locator('form select[data-settings-field="inputPriorityShortcuts"]')).toHaveCount(1);
  await expect(settings.locator('form select[data-settings-field="inputPriorityGestures"]')).toHaveCount(1);
  await expect(settings.locator('form select[data-settings-field]:not([data-settings-field="inputPriorityShortcuts"]):not([data-settings-field="inputPriorityGestures"])')).toHaveCount(0);
  await expect(settings.locator('input[type="radio"][data-settings-field="flow"]')).toHaveCount(2);
  await expect(
    settings.locator('input[type="radio"][data-settings-field="resizeMode"]'),
  ).toHaveCount(2);
  const fieldRadioLabels = async (field: string) =>
    settings
      .locator(`input[type="radio"][data-settings-field="${field}"]`)
      .evaluateAll((inputs) =>
        inputs.map((input) => [
          (input as HTMLInputElement).value,
          input.closest(".nl-pipe-settings-radio")?.querySelector(".nl-pipe-settings-radio-text")?.textContent,
        ]),
      );
  expect(await fieldRadioLabels("resizeMode")).toEqual([
    ["push", "Push"],
    ["split", "Split"],
  ]);
  expect(await fieldRadioLabels("flow")).toEqual([
    ["scroll", "Scroll"],
    ["tabs", "Tabs"],
  ]);
  expect(await fieldRadioLabels("stripPosition")).toEqual([
    ["bottom", "Bottom"],
    ["top", "Top"],
    ["left", "Left"],
    ["right", "Right"],
  ]);
  await expect(settings.locator('input[data-settings-field="gap"]')).toHaveCount(1);
  const rootGapInput = settings.locator('input[data-settings-field="gap"]');
  await expect(rootGapInput).toHaveAttribute("type", "text");
  await expect(rootGapInput).toHaveAttribute(
    "placeholder",
    "Default (8px)",
  );
  await expect(settings.locator('input[type="checkbox"][data-settings-field="autoCloseEmpty"]')).toHaveCount(1);
  await expect(settings.locator('input[type="checkbox"][data-settings-field="autoCloseEmpty"]')).toBeChecked();
  await expect(settings.locator('[data-settings-reset-trait="autoCloseEmpty"]')).toHaveCount(0);
  await expect(settings.locator('input[type="radio"][data-settings-field="stripPosition"]')).toHaveCount(4);
  const dragOutRadios = settings.locator('input[type="radio"][data-settings-field="dragOutPopout"]');
  await expect(dragOutRadios).toHaveCount(4);
  expect(
    await dragOutRadios.evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    ),
  ).toEqual(["auto", "pip", "window", "tab"]);
  expect(
    await dragOutRadios.evaluateAll((inputs) =>
      (inputs.find((input) => (input as HTMLInputElement).checked) as HTMLInputElement | undefined)?.value,
    ),
  ).toBe("auto");
  await expect(settings.locator('[data-settings-field="dragOutPopout"]')).toHaveCount(4);
  expect(
    await dragOutRadios.evaluateAll((inputs) =>
      inputs.map((input) => [
        (input as HTMLInputElement).value,
        input.closest(".nl-pipe-settings-radio")?.querySelector(".nl-pipe-settings-radio-text")?.textContent,
      ]),
    ),
  ).toEqual([
    ["auto", "Auto (Picture-in-Picture)"],
    ["pip", "Picture-in-Picture"],
    ["window", "New window"],
    ["tab", "New tab"],
  ]);
  await expect(settings.locator('text="Detach in layout"')).toHaveCount(0);
  await expect(settings.locator('[data-settings-form="pipe"]')).toContainText(
    "Pop-out mode",
  );
  const dragBackendRadios = settings.locator(
    'input[type="radio"][data-settings-field="dragBackend"]',
  );
  await expect(dragBackendRadios).toHaveCount(3);
  expect(
    await dragBackendRadios.evaluateAll((inputs) =>
      inputs.map((input) => [
        (input as HTMLInputElement).value,
        input.closest(".nl-pipe-settings-radio")?.querySelector(".nl-pipe-settings-radio-text")?.textContent,
      ]),
    ),
  ).toEqual([
    ["auto", "Auto (Native DnD)"],
    ["pointer", "Pointer"],
    ["native", "Native DnD"],
  ]);
  expect(
    await dragBackendRadios.evaluateAll((inputs) =>
      (inputs.find((input) => (input as HTMLInputElement).checked) as HTMLInputElement | undefined)?.value,
    ),
  ).toBe("auto");
  await expect(settings.locator('[data-settings-form="pipe"]')).toContainText("Drag engine");
  await settings
    .locator('input[type="radio"][data-settings-field="dragBackend"][value="pointer"]')
    .check();
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend))
    .toBe("pointer");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"dragBackend":"pointer"',
  );
  await settings
    .locator('input[type="radio"][data-settings-field="dragBackend"][value="native"]')
    .check();
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend))
    .toBe("native");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"dragBackend":"native"',
  );
  // Undo reverts the document-global backend radio to pointer.
  expect(await page.evaluate(() => window.__niriDemo.runAction("undo"))).toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend))
    .toBe("pointer");
  await expect(
    settings.locator('input[type="radio"][data-settings-field="dragBackend"][value="pointer"]'),
  ).toBeChecked();
  await settings
    .locator('input[type="radio"][data-settings-field="dragBackend"][value="auto"]')
    .check();
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend))
    .toBeUndefined();
  expect(await page.evaluate(() => window.__niriDemo.serialize())).not.toContain('"dragBackend"');
  const titleRadios = settings.locator('input[type="radio"][data-settings-field="titleDoubleClick"]');
  await expect(titleRadios).toHaveCount(3);
  expect(await titleRadios.evaluateAll((inputs) => (inputs.find((input) => (input as HTMLInputElement).checked) as HTMLInputElement | undefined)?.value)).toBe("niri");
  expect(
    await titleRadios.evaluateAll((inputs) =>
      inputs.map((input) => [
        (input as HTMLInputElement).value,
        input.closest(".nl-pipe-settings-radio")?.querySelector(".nl-pipe-settings-radio-text")?.textContent,
      ]),
    ),
  ).toEqual([
    ["niri", "Full niri"],
    ["web", "Web fill"],
    ["screen", "Fullscreen"],
  ]);
  const newPaneRadios = settings.locator('input[type="radio"][data-settings-field="newPaneType"]');
  await expect(newPaneRadios).toHaveCount(14);
  expect(await newPaneRadios.evaluateAll((inputs) => (inputs.find((input) => (input as HTMLInputElement).checked) as HTMLInputElement | undefined)?.value)).toBe("shell");
  expect(await newPaneRadios.evaluateAll((inputs) => (inputs.find((input) => (input as HTMLInputElement).value === "shell") as HTMLInputElement | undefined)?.closest(".nl-pipe-settings-radio")?.querySelector(".nl-pipe-settings-radio-text")?.textContent)).toBe("JS shell");
  expect(
    await newPaneRadios.evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    ),
  ).toContain("blank");
  const maxInput = settings.locator('input[data-settings-field="maxLength"]');
  await expect(maxInput).toHaveCount(1);
  await expect(maxInput).toHaveAttribute("list", "nl-pipe-field-root-maxlength-list");
  const listOptions = await settings
    .locator(`#${await maxInput.getAttribute("list")} option`)
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(listOptions).toEqual(["100%", "100cqmin", "100cqmax"]);
  const defaultLengthInput = settings.locator('input[data-settings-field="defaultLength"]');
  await expect(defaultLengthInput).toHaveValue("50%");
  const minLengthInput = settings.locator('input[data-settings-field="minLength"]');
  await expect(minLengthInput).toHaveValue("");
  // Invalid minLength/defaultLength reject via native validation.
  await minLengthInput.fill("10ch");
  await minLengthInput.press("Enter");
  await page.waitForTimeout(60);
  expect(await minLengthInput.evaluate((node) => (node as HTMLInputElement).validationMessage)).toContain(
    "CSS length",
  );
  await defaultLengthInput.fill("bogus");
  await defaultLengthInput.press("Enter");
  await page.waitForTimeout(60);
  expect(await defaultLengthInput.evaluate((node) => (node as HTMLInputElement).validationMessage)).not.toBe("");
  await minLengthInput.fill("90px");
  await minLengthInput.press("Enter");
  await defaultLengthInput.fill("33%");
  await defaultLengthInput.press("Enter");
  await page.waitForTimeout(120);
  const rootLengthTraits = await page.evaluate(() => {
    const root = window.__niriDemo.doc().nodes.root as { defaultLength?: string; minLength?: string };
    return { defaultLength: root.defaultLength, minLength: root.minLength };
  });
  expect(rootLengthTraits).toEqual({ defaultLength: "33%", minLength: "90px" });
  // Restore root maxLength test flow below (defaultLength/minLength stay set and
  // are inherited by the new pipe).

  // Invalid maxLength is rejected by native validation and leaves the doc intact.
  await maxInput.fill("50ch");
  await maxInput.press("Enter");
  await page.waitForTimeout(80);
  expect(await maxInput.evaluate((node) => (node as HTMLInputElement).validationMessage)).toContain(
    "CSS length",
  );
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { maxLength?: string }).maxLength)).toBeUndefined();

  // Empty input maps to the serialized no-limit state `null` (never "none"),
  // and clearing the root cap lets the centered settings pipe return to 720px.
  await maxInput.fill("");
  await maxInput.press("Enter");
  await page.waitForTimeout(120);
  expect(
    await page.evaluate(() =>
      Object.prototype.hasOwnProperty.call(window.__niriDemo.doc().nodes.root, "maxLength")
        ? (window.__niriDemo.doc().nodes.root as { maxLength?: string | null }).maxLength
        : "missing",
    ),
  ).toBeNull();
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain('"maxLength":null');
  await expect
    .poll(() => page.evaluate(() => document.querySelector(".nl-settings-inner-wrap")!.getBoundingClientRect().width))
    .toBeCloseTo(720, 0);

  await maxInput.fill("480px");
  await maxInput.press("Enter");
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { maxLength?: string }).maxLength)).toBe("480px");
  await expect
    .poll(() => page.evaluate(() => document.querySelector(".nl-settings-inner-wrap")!.getBoundingClientRect().width))
    .toBeCloseTo(480, 0);

  await settings.locator('input[type="radio"][data-settings-field="flow"][value="tabs"]').check();
  // flow:tabs switches the settings embed to tabs mode; re-select fields so
  // the remaining flat-form controls stay visible.
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  await settings.locator('input[type="radio"][data-settings-field="resizeMode"][value="split"]').check();
  await settings.locator('input[type="radio"][data-settings-field="titleDoubleClick"][value="web"]').check();

  // Gap accepts CSS length strings and stores them verbatim; geometry resolves
  // them to px, JSON keeps the string, and invalid/empty inputs are safe.
  const rootGapGeometry = () =>
    page.evaluate(() => {
      const geo = window.__niriDemo.handle.layout.geometry;
      const box = geo.byId.get("root")!;
      const children = box.childIds
        .map((id) => geo.byId.get(id))
        .filter((child): child is NonNullable<typeof child> => Boolean(child && !child.hidden));
      const first = children[0];
      const second = children[1];
      const neighborGap = first && second ? second.x - (first.x + first.width) : null;
      return {
        gap: box.gap,
        optionsGap: geo.options.gap,
        innerWidth: box.inner.width,
        innerHeight: box.inner.height,
        neighborGap,
        axis: box.flowAxis,
      };
    });
  await rootGapInput.fill("var(--layout-gap)");
  await rootGapInput.press("Enter");
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as { gap?: unknown }).gap))
    .toBe("var(--layout-gap)");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"gap":"var(--layout-gap)"',
  );
  let gapGeometry = await rootGapGeometry();
  expect(gapGeometry.gap).toBeCloseTo(gapGeometry.optionsGap, 5);
  if (gapGeometry.axis === "x" && gapGeometry.neighborGap !== null) {
    expect(Math.abs(gapGeometry.neighborGap - gapGeometry.gap!)).toBeLessThan(0.05);
  }
  await settings.locator('input[data-settings-field="gap"]').fill("2cqmin");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as { gap?: unknown }).gap))
    .toBe("2cqmin");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain('"gap":"2cqmin"');
  gapGeometry = await rootGapGeometry();
  expect(gapGeometry.gap).toBeCloseTo(
    Math.min(gapGeometry.innerWidth, gapGeometry.innerHeight) * 0.02,
    3,
  );
  if (gapGeometry.axis === "x" && gapGeometry.neighborGap !== null) {
    expect(Math.abs(gapGeometry.neighborGap - gapGeometry.gap!)).toBeLessThan(0.05);
  }
  const rootGapInvalid = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>(
      'input[data-settings-field="gap"]',
    )!;
    input.value = "bogus";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return {
      message: input.validationMessage,
      stored: (window.__niriDemo.doc().nodes.root as { gap?: unknown }).gap,
    };
  });
  expect(rootGapInvalid.message).toContain("CSS length");
  expect(rootGapInvalid.stored).toBe("2cqmin");
  await settings.locator('input[data-settings-field="gap"]').fill("");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as { gap?: unknown }).gap))
    .toBeNull();
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain('"gap":null');
  gapGeometry = await rootGapGeometry();
  expect(gapGeometry.gap).toBeCloseTo(gapGeometry.optionsGap, 5);

  // autoCloseEmpty is a real checkbox on root too (default resolved true).
  await settings.locator('input[type="checkbox"][data-settings-field="autoCloseEmpty"]').uncheck();
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as { autoCloseEmpty?: unknown }).autoCloseEmpty))
    .toBe(false);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"autoCloseEmpty":false',
  );
  expect(
    await page.evaluate(() => window.__niriDemo.handle.layout.geometry.byId.get("root")?.autoCloseEmpty),
  ).toBe(false);
  await settings.locator('input[type="checkbox"][data-settings-field="autoCloseEmpty"]').check();
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes.root as { autoCloseEmpty?: unknown }).autoCloseEmpty))
    .toBe(true);
  expect(
    await page.evaluate(() => window.__niriDemo.handle.layout.geometry.byId.get("root")?.autoCloseEmpty),
  ).toBe(true);

  await settings.locator('input[data-settings-field="gap"]').fill("14");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await settings.locator('input[type="radio"][data-settings-field="stripPosition"][value="top"]').check();
  await settings.locator('input[type="radio"][data-settings-field="newPaneType"][value="blank"]').check();
  await page.waitForTimeout(120);
  const fields = await page.evaluate(() => {
    const doc = window.__niriDemo.doc() as unknown as {
      resizeMode?: string;
      titleDoubleClick?: string;
      nodes: Record<string, unknown>;
    };
    const root = doc.nodes.root as unknown as unknown as Record<string, unknown>;
    return {
      flow: root.flow,
      rootResizeMode: root.resizeMode,
      legacyResizeMode: doc.resizeMode,
      titleDoubleClick: root.titleDoubleClick,
      legacyTitleDoubleClick: doc.titleDoubleClick,
      gap: root.gap,
      stripPosition: root.stripPosition,
      maxLength: root.maxLength,
      newPaneType: root.newPaneType,
      ser: window.__niriDemo.serialize(),
    };
  });
  expect(fields).toMatchObject({
    flow: "tabs",
    rootResizeMode: "split",
    legacyResizeMode: undefined,
    titleDoubleClick: "web",
    legacyTitleDoubleClick: undefined,
    gap: 14,
    stripPosition: "top",
    maxLength: "480px",
    newPaneType: "blank",
  });
  expect(fields.ser).toContain('"resizeMode":"split"');
  expect(fields.ser).toContain('"titleDoubleClick":"web"');
  expect(fields.ser).toContain('"maxLength":"480px"');
  expect(fields.ser).toContain('"newPaneType":"blank"');
  expect(fields.ser).toContain('"stripPosition":"top"');

  // Close settings and create a new nested pipe: geometry resolves inherited traits from root.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  const beforeIds = await page.evaluate(() => {
    const root = window.__niriDemo.doc().nodes.root as { children: string[] };
    return [...root.children];
  });
  await page.evaluate(() => window.__niriDemo.runAction("addPipe"));
  await page.waitForTimeout(160);
  const inherited = await page.evaluate((known) => {
    const handle = window.__niriDemo.handle;
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const newId = root.children.find((id) => !known.includes(id));
    if (!newId) return null;
    const box = handle.layout.geometry.byId.get(newId)!;
    return {
      id: newId,
      flow: box.flowMode,
      resizeMode: box.resizeMode,
      gap: box.gap,
      stripPosition: box.stripPosition,
      maxLength: box.maxLength,
      defaultLength: box.defaultLength,
      minLength: box.minLength,
      newPaneType: box.newPaneType,
      paneType: (doc.nodes[(doc.nodes[newId] as { children: string[] }).children[0]!] as { paneType?: string }).paneType,
    };
  }, beforeIds);
  expect(inherited).not.toBeNull();
  expect(inherited).toMatchObject({
    flow: "tabs",
    resizeMode: "split",
    gap: 14,
    stripPosition: "top",
    maxLength: "480px",
    defaultLength: "fill",
    minLength: "90px",
    newPaneType: "blank",
    paneType: "blank",
  });
});

test("newPaneType trait drives every default newPane entry point", async ({ page }) => {
  await open(page);
  const root = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  const activeBlankCount = () =>
    page.evaluate(() => {
      const doc = window.__niriDemo.doc() as {
        layers: Array<{ id: string; rootId: string }>;
        activeLayerId: string;
        nodes: Record<string, { kind: string; paneType?: string; children?: string[] }>;
      };
      const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
      if (!layer) return 0;
      let count = 0;
      const walk = (id: string): void => {
        const node = doc.nodes[id];
        if (!node) return;
        if (node.kind === "pane") {
          if (node.paneType === "blank") count += 1;
        } else {
          for (const child of node.children ?? []) walk(child);
        }
      };
      walk(layer.rootId);
      return count;
    });
  const activePaneTypes = () =>
    page.evaluate(() => {
      const doc = window.__niriDemo.doc() as {
        layers: Array<{ id: string; rootId: string }>;
        activeLayerId: string;
        nodes: Record<string, { kind: string; paneType?: string; children?: string[] }>;
      };
      const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
      if (!layer) return [];
      const types: Array<string | undefined> = [];
      const walk = (id: string): void => {
        const node = doc.nodes[id];
        if (!node) return;
        if (node.kind === "pane") types.push(node.paneType);
        else for (const child of node.children ?? []) walk(child);
      };
      walk(layer.rootId);
      return types;
    });

  // Configure the inherited trait programmatically (equivalent to fields) and
  // exercise all callers: empty-space click, settings + Pane, Alt+T,
  // Alt+Shift+T, strip "+", and JS shell pane.add()/pipe.add() omitted kind.
  await clearLayout(page);
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "setPipeTraits", pipeId: "root", patches: [{ trait: "newPaneType", value: "blank" }] });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(100);
  const layoutBox = (await page.locator("#layout").boundingBox())!;
  await page.mouse.click(layoutBox.x + layoutBox.width / 2, layoutBox.y + layoutBox.height * 0.45);
  await expect.poll(activePaneTypes).toEqual(["blank"]);

  // Settings "+ Pane" on root inserts using the root trait.
  await root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label").click();
  const settings = root.locator(":scope > .nl-pipe-settings");
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-action="addPane"]').click();
  await page.waitForTimeout(100);
  expect(await activePaneTypes()).toEqual(["blank", "blank"]);
  await page.keyboard.press("Escape");

  // Alt+T inserts into the active owner pipe (inherits trait); addPipe shows
  // up as unassigned in the simplified shortcut list but still creates a new
  // pipe whose first pane uses the inherited trait.
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__niriDemo.runAction("addPipe"));
  await page.waitForTimeout(100);
  expect(await activePaneTypes()).toEqual(["blank", "blank", "blank", "blank"]);

  // Strip "+" appends using the target pipe's inherited trait.
  const beforeStripAdd = (await activePaneTypes()).length;
  await page.locator(".nl-layer.is-active .nl-pipe-strip-add").last().click();
  await expect.poll(async () => (await activePaneTypes()).length).toBe(beforeStripAdd + 1);
  expect((await activePaneTypes()).every((type) => type === "blank")).toBe(true);

  // JS shell omitted kinds resolve the target pipe trait; explicit kind wins.
  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell.locator(".nl-shell-editor .cm-editor")).toHaveCount(1);
  const blankBeforeShellAdd = await activeBlankCount();
  await replaceShellCode(page, shell, "return niri.pane.add().id;");
  await shell.locator(".nl-shell-run").click();
  await expect.poll(activeBlankCount).toBe(blankBeforeShellAdd + 1);

  const pipesBeforeShellAdd = await page.evaluate(
    () => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pipe").length,
  );
  await replaceShellCode(page, shell, "return niri.pipe.add().id;");
  await shell.locator(".nl-shell-run").click();
  await expect
    .poll(() => page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pipe").length))
    .toBe(pipesBeforeShellAdd + 1);
  expect(await activeBlankCount()).toBe(blankBeforeShellAdd + 2);

  await replaceShellCode(page, shell, 'return niri.pane.add("graph").id;');
  await shell.locator(".nl-shell-run").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.values(window.__niriDemo.doc().nodes).filter(
          (node) => node.kind === "pane" && (node as { paneType?: string }).paneType === "graph",
        ).length,
      ),
    )
    .toBeGreaterThanOrEqual(1);
});

test("non-root settings exposes only tabs + layers + fields, blank fields inherit parent with placeholders, and links to root settings", async ({
  page,
}) => {
  await open(page);
  const strip = '.nl-pipe[data-node-id="pipe-graph"]';
  await page.locator(`${strip} > .nl-pipe-strip .nl-pipe-strip-label`).click();
  const settings = page.locator(`${strip} > .nl-pipe-settings`);
  await expect(settings).toBeVisible();
  await expect(settings.locator("[data-settings-embed-tab]")).toHaveText(["tabs", "layers", "preferences"]);
  await expect(settings.locator(".nl-settings-pane")).toHaveCount(3);
  await expect(settings.locator('.nl-settings-pane[data-settings-panel="keys"]')).toHaveCount(0);
  await expect(settings.locator('.nl-settings-pane[data-settings-panel="import"]')).toHaveCount(0);
  const link = settings.locator("[data-settings-root-link]");
  await expect(link).toBeVisible();
  await expect(link).toHaveText("Root settings");
  const linkStyle = await link.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      tag: el.tagName,
      textDecoration: style.textDecorationLine,
      cursor: style.cursor,
      minHeight: Number.parseFloat(style.minHeight),
      borderRadius: Number.parseFloat(style.borderRadius),
      borderWidth: Number.parseFloat(style.borderTopWidth),
    };
  });
  expect(linkStyle.tag).toBe("BUTTON");
  expect(linkStyle.textDecoration).toBe("none");
  expect(linkStyle.cursor).toBe("pointer");
  expect(linkStyle.minHeight).toBeGreaterThanOrEqual(24);
  expect(linkStyle.borderRadius).toBeGreaterThanOrEqual(6);
  expect(linkStyle.borderWidth).toBeGreaterThanOrEqual(1);

  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const form = settings.locator(".nl-pipe-settings-form");
  await expect(form).toBeVisible();
  await expect(settings.locator("fieldset")).toHaveCount(0);
  await expect(settings.locator("[data-settings-section]")).toHaveCount(0);
  await expect(form.locator("[data-settings-field]")).toHaveCount(56);
  const flowSelect = settings.locator('input[type="radio"][data-settings-field="flow"]');
  await expect(flowSelect).toHaveCount(3);
  await expect(flowSelect.first()).toBeChecked();
  await expect(flowSelect.first().locator("xpath=..").locator(".nl-pipe-settings-radio-text")).toHaveText("Inherited: Scroll");
  const gapInput = settings.locator('input[data-settings-field="gap"]');
  await expect(gapInput).toHaveAttribute("type", "text");
  await expect(gapInput).toHaveAttribute(
    "placeholder",
    "Inherited: 8px",
  );
  const autoClose = settings.locator('input[type="checkbox"][data-settings-field="autoCloseEmpty"]');
  await expect(autoClose).toHaveCount(1);
  await expect(autoClose).toBeChecked();
  await expect(settings.locator('[data-settings-reset-trait="autoCloseEmpty"]')).toHaveCount(0);
  const stripSelect = settings.locator('input[type="radio"][data-settings-field="stripPosition"]');
  await expect(stripSelect).toHaveCount(5);
  await expect(stripSelect.first()).toBeChecked();
  await expect(stripSelect.first().locator("xpath=..").locator(".nl-pipe-settings-radio-text")).toHaveText("Inherited: Bottom");
  await expect(settings.locator('input[data-settings-field="maxLength"]')).toHaveAttribute(
    "placeholder",
    "Inherited: 100%",
  );
  await expect(settings.locator('input[data-settings-field="defaultLength"]')).toHaveAttribute(
    "placeholder",
    "Inherited: fill",
  );
  await expect(settings.locator('input[data-settings-field="fillMinLength"]')).toHaveAttribute(
    "placeholder",
    "Inherit: 33% (≈3 visible)",
  );
  await expect(settings.locator('input[data-settings-field="minLength"]')).toHaveAttribute(
    "placeholder",
    "Inherited: Unlimited",
  );
  const paneTypeSelect = settings.locator('input[type="radio"][data-settings-field="newPaneType"]');
  await expect(paneTypeSelect).toHaveCount(15);
  await expect(paneTypeSelect.first()).toBeChecked();
  await expect(paneTypeSelect.first().locator("xpath=..").locator(".nl-pipe-settings-radio-text")).toHaveText("Inherited: shell");
  // Non-root newPaneType has two rows only: inherit + builtin on the same row,
  // host types on the second row.
  const paneTypeRows = settings.locator('[data-pane-type-row]');
  await expect(paneTypeRows).toHaveCount(2);
  await expect(paneTypeRows.nth(0)).toHaveAttribute("data-pane-type-row", "builtin");
  await expect(paneTypeRows.nth(1)).toHaveAttribute("data-pane-type-row", "host");
  expect(
    await paneTypeRows
      .nth(0)
      .locator('input[type="radio"][data-settings-field="newPaneType"]')
      .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value)),
  ).toEqual(["", "shell", "blank", "iframe"]);
  const paneTypePlacement = await settings
    .locator('input[type="radio"][data-settings-field="newPaneType"]')
    .evaluateAll((inputs) => {
      const inherit = inputs.find((input) => (input as HTMLInputElement).value === "")!;
      const shell = inputs.find((input) => (input as HTMLInputElement).value === "shell")!;
      const inheritRow = inherit.closest(".nl-pipe-settings-radio-row");
      const shellRow = shell.closest(".nl-pipe-settings-radio-row");
      const inheritBox = inherit.getBoundingClientRect();
      const shellBox = shell.getBoundingClientRect();
      return {
        sameRow: inheritRow === shellRow && inheritRow !== null,
        rowKind: inheritRow?.getAttribute("data-pane-type-row"),
        topDelta: Math.abs(inheritBox.top - shellBox.top),
        inheritBeforeShell: inheritBox.left < shellBox.left,
      };
    });
  expect(paneTypePlacement.sameRow).toBe(true);
  expect(paneTypePlacement.rowKind).toBe("builtin");
  expect(paneTypePlacement.topDelta).toBeLessThan(2);
  expect(paneTypePlacement.inheritBeforeShell).toBe(true);

  // autoCloseEmpty is an inherited checkbox: toggling stores an explicit value,
  // shows the reset-to-inherit button, and resetting removes the override.
  await autoClose.uncheck();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__niriDemo.doc().nodes["pipe-graph"] as { autoCloseEmpty?: unknown }).autoCloseEmpty,
      ),
    )
    .toBe(false);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"autoCloseEmpty":false',
  );
  expect(
    await page.evaluate(() =>
      window.__niriDemo.handle.layout.geometry.byId.get("pipe-graph")?.autoCloseEmpty,
    ),
  ).toBe(false);
  const autoCloseReset = settings.locator('[data-settings-reset-trait="autoCloseEmpty"]');
  await expect(autoCloseReset).toHaveCount(1);
  await expect(autoCloseReset).toHaveText("Inherit");
  await expect(autoCloseReset).toHaveAttribute("title", "Inherit from parent group");
  await autoCloseReset.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.prototype.hasOwnProperty.call(window.__niriDemo.doc().nodes["pipe-graph"], "autoCloseEmpty"),
      ),
    )
    .toBe(false);
  await expect(
    settings.locator('input[type="checkbox"][data-settings-field="autoCloseEmpty"]'),
  ).toBeChecked();
  await expect(settings.locator('[data-settings-reset-trait="autoCloseEmpty"]')).toHaveCount(0);

  // Gap accepts CSS string tokens on non-root pipes, resolves to geometry px,
  // keeps them in serialized JSON, rejects invalid input, and clears to inherit.
  const graphGapGeometry = () =>
    page.evaluate(() => {
      const geo = window.__niriDemo.handle.layout.geometry;
      const box = geo.byId.get("pipe-graph")!;
      return {
        gap: box.gap,
        optionsGap: geo.options.gap,
        innerWidth: box.inner.width,
        innerHeight: box.inner.height,
      };
    });
  await settings.locator('input[data-settings-field="gap"]').fill("var(--layout-gap)");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__niriDemo.doc().nodes["pipe-graph"] as { gap?: unknown }).gap,
      ),
    )
    .toBe("var(--layout-gap)");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"gap":"var(--layout-gap)"',
  );
  let graphGap = await graphGapGeometry();
  expect(graphGap.gap).toBeCloseTo(graphGap.optionsGap, 5);
  await settings.locator('input[data-settings-field="gap"]').fill("2cqmin");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__niriDemo.doc().nodes["pipe-graph"] as { gap?: unknown }).gap,
      ),
    )
    .toBe("2cqmin");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain('"gap":"2cqmin"');
  graphGap = await graphGapGeometry();
  expect(graphGap.gap).toBeCloseTo(
    Math.min(graphGap.innerWidth, graphGap.innerHeight) * 0.02,
    3,
  );
  const graphGapInvalid = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>(
      'input[data-settings-field="gap"]',
    )!;
    input.value = "50ch";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return {
      message: input.validationMessage,
      stored: (window.__niriDemo.doc().nodes["pipe-graph"] as { gap?: unknown }).gap,
    };
  });
  expect(graphGapInvalid.message).toContain("CSS length");
  expect(graphGapInvalid.stored).toBe("2cqmin");
  await settings.locator('input[data-settings-field="gap"]').fill("");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.prototype.hasOwnProperty.call(window.__niriDemo.doc().nodes["pipe-graph"], "gap"),
      ),
    )
    .toBe(false);
  await expect(settings.locator('input[data-settings-field="gap"]')).toHaveAttribute(
    "placeholder",
    "Inherited: 8px",
  );
  graphGap = await graphGapGeometry();
  expect(graphGap.gap).toBeCloseTo(graphGap.optionsGap, 5);

  // Explicit values override the parent and serialize on the pipe.
  await settings.locator('input[type="radio"][data-settings-field="flow"][value="tabs"]').check();
  await settings.locator('input[type="radio"][data-settings-field="stripPosition"][value="top"]').check();
  await settings.locator('input[type="radio"][data-settings-field="newPaneType"][value="blank"]').check();
  await settings.locator('input[data-settings-field="gap"]').fill("18");
  await settings.locator('input[data-settings-field="gap"]').press("Enter");
  await settings.locator('input[data-settings-field="maxLength"]').fill("80%");
  await settings.locator('input[data-settings-field="maxLength"]').press("Enter");
  await settings.locator('input[data-settings-field="defaultLength"]').fill("220px");
  await settings.locator('input[data-settings-field="defaultLength"]').press("Enter");
  await settings.locator('input[data-settings-field="minLength"]').fill("90px");
  await settings.locator('input[data-settings-field="minLength"]').press("Enter");
  await page.waitForTimeout(140);
  const explicit = await page.evaluate(() => {
    const node = window.__niriDemo.doc().nodes["pipe-graph"] as unknown as Record<string, unknown>;
    return {
      flow: node.flow,
      stripPosition: node.stripPosition,
      gap: node.gap,
      maxLength: node.maxLength,
      defaultLength: node.defaultLength,
      minLength: node.minLength,
      newPaneType: node.newPaneType,
    };
  });
  expect(explicit).toEqual({
    flow: "tabs",
    stripPosition: "top",
    gap: 18,
    maxLength: "80%",
    defaultLength: "220px",
    minLength: "90px",
    newPaneType: "blank",
  });

  // Clearing every inherited field removes the explicit override (dash = inherit).
  await flowSelect.first().check();
  await stripSelect.first().check();
  await paneTypeSelect.first().check();
  const clearField = async (key: string) => {
    const input = settings.locator(`input[data-settings-field="${key}"]`);
    await input.fill("");
    await input.press("Enter");
    await page.waitForTimeout(50);
  };
  await clearField("gap");
  await clearField("maxLength");
  await clearField("defaultLength");
  await clearField("minLength");
  await page.waitForTimeout(100);
  const inherited = await page.evaluate(() => {
    const node = window.__niriDemo.doc().nodes["pipe-graph"] as unknown as Record<string, unknown>;
    return ["flow", "stripPosition", "gap", "autoCloseEmpty", "maxLength", "defaultLength", "minLength", "newPaneType"].filter(
      (key) => Object.prototype.hasOwnProperty.call(node, key),
    );
  });
  expect(inherited).toEqual([]);

  // Parent changes flow into non-root computed placeholders.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "setPipeTraits", pipeId: "root", patches: [{ trait: "defaultLength", value: "30%" }] });
    demo.history.apply({ type: "setPipeTraits", pipeId: "root", patches: [{ trait: "minLength", value: "120px" }] });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(120);
  // Same-axis inheritance: root is x, so changing root defaultLength does NOT
  // leak into this vertical child; minLength still inherits across axes.
  await expect(settings.locator('input[data-settings-field="defaultLength"]')).toHaveAttribute(
    "placeholder",
    "Inherited: fill",
  );
  await expect(settings.locator('input[data-settings-field="minLength"]')).toHaveAttribute(
    "placeholder",
    "Inherited: 120px",
  );

  // Clicking the link jumps to the root settings panel (root keeps all tabs).
  await link.click();
  await page.waitForTimeout(120);
  await expect(settings).toHaveCount(0);
  const rootSettings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(rootSettings).toBeVisible();
  await expect(rootSettings.locator("[data-settings-embed-tab]")).toHaveText([
    "tabs",
    "layers",
    "preferences",
    "history",
    "keys",
    "import json",
  ]);
});

test("global single tabs bar hides nested strips and settings tabs tree manages nested groups", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  const flatFields = settings.locator('[data-settings-form="pipe"] [data-settings-field]');
  await expect(flatFields).toHaveCount(48);
  const singleSelect = settings.locator('input[type="radio"][data-settings-field="singleTabsBar"]');
  await expect(singleSelect).toHaveCount(2);
  await expect(singleSelect.first()).toBeChecked();
  await settings.locator('input[type="radio"][data-settings-field="singleTabsBar"][value="true"]').check();
  await page.waitForTimeout(180);
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).singleTabsBar)).toBe(true);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);

  // Only the root pipe keeps a strip in the active layer; nested group pipes
  // no longer render per-group strips.
  const stripState = await page.evaluate(() => {
    const layerEl = document.querySelector(".nl-layer.is-active") as HTMLElement;
    const strips = Array.from(layerEl.querySelectorAll<HTMLElement>(".nl-pipe-strip"));
    return {
      count: strips.length,
      owners: strips.map((strip) => strip.closest<HTMLElement>(".nl-pipe")?.dataset.nodeId),
      nestedStrips: Array.from(
        layerEl.querySelectorAll<HTMLElement>('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip'),
      ).length,
      rootStripVisible: Boolean(layerEl.querySelector('.nl-pipe[data-node-id="root"] > .nl-pipe-strip')),
    };
  });
  expect(stripState).toEqual({
    count: 1,
    owners: ["root"],
    nestedStrips: 0,
    rootStripVisible: true,
  });
  // Global single bar renders nested pipe groups like browser tab groups:
  // group headers + color underline, expandable members, active leaf/path.
  const singleBar = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip');
  await expect(singleBar.locator(".nl-single-tab-group")).toHaveCount(7);
  await expect(singleBar.locator(".nl-single-tab-group-header")).toHaveCount(7);
  await expect(singleBar.locator('[data-single-tab-group-wrap="pipe-graph"]')).toHaveAttribute("data-collapsed", "false");
  await expect(singleBar.locator('.nl-single-tab-leaf[data-child-id="graph"]')).toHaveClass(/is-active/);
  const groupGraphHeader = singleBar.locator('[data-single-tab-group="pipe-graph"]');
  await expect(groupGraphHeader).toHaveAttribute("aria-expanded", "true");
  const controlsId = await groupGraphHeader.getAttribute("aria-controls");
  expect(controlsId).toBeTruthy();
  await expect(page.locator(`#${controlsId}`)).toHaveAttribute(
    "data-single-tab-group-wrap",
    "pipe-graph",
  );
  await expect(singleBar.locator(".nl-single-tab-leaf").first()).not.toHaveAttribute("role", "tab");
  await expect(singleBar.locator('.nl-single-tab-leaf[data-child-id="graph"]')).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(singleBar.locator('.nl-pipe-strip-label[data-pipe-id="root"]')).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  // Collapsing a group keeps the active tab visible as a Firefox-style proxy,
  // without changing the active pane or closing settings.
  await groupGraphHeader.click();
  await page.waitForTimeout(100);
  const graphGroupWrap = singleBar.locator('[data-single-tab-group-wrap="pipe-graph"]');
  await expect(graphGroupWrap).toHaveAttribute("data-collapsed", "true");
  await expect(graphGroupWrap.locator('[data-single-tab-group="pipe-graph"]')).toHaveAttribute("aria-expanded", "false");
  await expect(graphGroupWrap.locator('.nl-single-tab-leaf[data-child-id="graph"]:not(.nl-single-tab-proxy)')).toHaveCount(0);
  await expect(graphGroupWrap.locator('.nl-single-tab-proxy[data-child-id="graph"]')).toHaveClass(/is-active/);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId;
  })).toBe("graph");
  // Re-expanding restores the real leaf; nested groups are independently
  // expandable and leaves activate their pane.
  await groupGraphHeader.click();
  await page.waitForTimeout(100);
  await expect(graphGroupWrap.locator('.nl-single-tab-leaf[data-child-id="graph"]')).toHaveClass(/is-active/);
  const editorsGroupWrap = singleBar.locator('[data-single-tab-group-wrap="editors"]');
  await expect(editorsGroupWrap.locator('.nl-single-tab-leaf[data-child-id="editor-model"]')).toHaveCount(1);
  await singleBar.locator('[data-single-tab-group="editors"]').click();
  await page.waitForTimeout(100);
  await expect(editorsGroupWrap).toHaveAttribute("data-collapsed", "true");
  await expect(editorsGroupWrap.locator('.nl-single-tab-leaf[data-child-id="editor-model"]')).toHaveCount(0);
  await expect(singleBar.locator('[data-single-tab-group-wrap="pipe-source"] [data-child-id="diagnostics"]')).toHaveCount(1);
  await singleBar.locator('.nl-single-tab-leaf[data-child-id="diagnostics"]').click();
  await page.waitForTimeout(180);
  await expect(singleBar.locator('.nl-single-tab-leaf[data-child-id="diagnostics"]')).toHaveClass(/is-active/);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId;
  })).toBe("diagnostics");

  // Reopen root settings: tab list is now a tree with nested groups/panes.
  const root = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  await root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label").click();
  const reopened = root.locator(":scope > .nl-pipe-settings");
  await expect(reopened).toBeVisible();
  await expect(reopened.locator(".nl-pipe-settings-actions select[data-settings-strip]")).toHaveCount(0);
  const tree = reopened.locator(
    '.nl-settings-pane[data-settings-panel="tabs"] .nl-pipe-settings-tree',
  );
  // The tree disclosure arrow is a real control-sized target with a large glyph.
  const toggleStyle = await tree.locator('[data-settings-tree-toggle="pipe-column"]').evaluate((el) => {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return { width: box.width, height: box.height, fontSize: Number.parseFloat(style.fontSize) };
  });
  expect(toggleStyle.width).toBeGreaterThanOrEqual(32);
  expect(toggleStyle.height).toBeGreaterThanOrEqual(32);
  expect(toggleStyle.fontSize).toBeGreaterThanOrEqual(16);
  await expect(tree.locator('[data-child-id="editors"]')).toHaveAttribute("data-child-depth", "1");
  await expect(tree.locator('[data-child-id="editor-model"]')).toHaveCount(0);
  await tree.locator('[data-settings-tree-toggle="editors"]').click();
  await page.waitForTimeout(80);
  await expect(tree.locator('[data-child-id="editor-model"]')).toHaveAttribute("data-child-depth", "2");
  await expect(tree.locator('[data-child-id="symbols"]')).toHaveAttribute("data-child-depth", "1");

  // Collapse/expand nested group rows.
  const beforeRows = await tree.locator(".nl-pipe-settings-row").count();
  await tree.locator('[data-settings-tree-toggle="pipe-column"]').click();
  await page.waitForTimeout(100);
  await expect(tree.locator('[data-child-id="editors"]')).toHaveCount(0);
  expect(await tree.locator(".nl-pipe-settings-row").count()).toBeLessThan(beforeRows);
  await tree.locator('[data-settings-tree-toggle="pipe-column"]').click();
  await page.waitForTimeout(100);
  await expect(tree.locator('[data-child-id="editors"]')).toHaveCount(1);

  // Open nested group settings directly from the tree (useful without strips).
  await tree.locator('[data-settings-open-pipe="editors"]').click();
  await page.waitForTimeout(120);
  await expect(root.locator(":scope > .nl-pipe-settings")).toHaveCount(0);
  const nestedSettings = page.locator('.nl-pipe[data-node-id="editors"] > .nl-pipe-settings');
  await expect(nestedSettings).toBeVisible();
  await expect(nestedSettings.locator("[data-settings-embed-tab]")).toHaveText(["tabs", "layers", "preferences"]);
  await nestedSettings.locator("[data-settings-root-link]").click();
  await page.waitForTimeout(120);
  await expect(root.locator(":scope > .nl-pipe-settings")).toBeVisible();

  // Focus a nested pane via the tree; tabs mode/hidden panes switch correctly.
  await reopened.locator('[data-settings-focus="editor-model"]').click();
  await page.waitForTimeout(160);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId;
  })).toBe("editor-model");

  // Turning the global field off restores per-pipe strips.
  const root2 = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  await root2.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label").click();
  const s2 = root2.locator(":scope > .nl-pipe-settings");
  await s2.locator('input[type="radio"][data-settings-field="singleTabsBar"][value="false"]').check();
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).singleTabsBar)).toBeUndefined();
  expect(
    await page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip').count(),
  ).toBe(1);
});

test("APG semantics: navigation strips, aria relationships, tree list, splitter keyboard and live drop announcements", async ({
  page,
}) => {
  await open(page);
  const root = page.locator('.nl-layer.is-active .nl-pipe[data-node-id="root"]');
  await expect(root).toHaveAttribute("aria-label", /niri/);
  const rootStrip = root.locator(":scope > .nl-pipe-strip");
  await expect(rootStrip).toHaveAttribute("role", "navigation");
  await expect(rootStrip).toHaveAttribute("aria-label", /niri/);
  const rootLabel = rootStrip.locator(".nl-pipe-strip-label");
  await expect(rootLabel).toHaveAttribute("aria-expanded", "false");
  const rootChip = rootStrip.locator(".nl-pipe-strip-tab[data-child-id]").first();
  await expect(rootChip).not.toHaveAttribute("role", "tab");
  await expect(rootChip).toHaveAttribute("aria-current", "true");

  // Document splitter keyboard resize in the active root.
  const docSplitter = root.locator(":scope > .nl-pipe-body > .nl-pipe-track > .nl-splitter").first();
  await expect(docSplitter).toHaveAttribute("tabindex", "0");
  const beforeDoc = Number(await docSplitter.getAttribute("aria-valuenow"));
  await docSplitter.focus();
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(async () => Number(await docSplitter.getAttribute("aria-valuenow")))
    .not.toBe(beforeDoc);

  const settings = await openRootSettings(page);
  await expect(rootLabel).toHaveAttribute("aria-expanded", "true");
  const settingsId = await rootLabel.getAttribute("aria-controls");
  expect(settingsId).toBeTruthy();
  await expect(page.locator(`#${settingsId}`)).toHaveClass("nl-pipe-settings");
  const embedStrip = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-strip");
  await expect(embedStrip).toHaveAttribute("role", "navigation");
  const activeEmbedTab = embedStrip.locator('[data-settings-embed-tab].is-active');
  await expect(activeEmbedTab).toHaveAttribute("aria-current", "true");
  await expect(activeEmbedTab).not.toHaveAttribute("role", "tab");
  const panelId = await activeEmbedTab.getAttribute("aria-controls");
  expect(panelId).toBeTruthy();
  const activePanel = page.locator(`#${panelId}`);
  await expect(activePanel).toHaveAttribute("role", "region");
  const tabsTree = settings.locator('.nl-settings-pane[data-settings-panel="tabs"] .nl-pipe-settings-tree');
  await expect(tabsTree).toHaveAttribute("role", "list");
  await expect(tabsTree.locator(".nl-pipe-settings-tree-row").first()).toHaveAttribute("role", "listitem");

  // Every pane is labelled by its visible title node, not an internal id.
  const sourcePane = page.locator('.nl-pane[data-pane-id="source"]');
  const labelledBy = await sourcePane.getAttribute("aria-labelledby");
  expect(labelledBy).toBeTruthy();
  await expect(page.locator(`#${labelledBy}`)).toHaveClass("nl-pane-title-text");

  // Settings splitter is focusable and adjusts pane height with ArrowDown/Home.
  const settingsSplitter = settings.locator(".nl-settings-splitter").first();
  await expect(settingsSplitter).toHaveAttribute("role", "separator");
  await expect(settingsSplitter).toHaveAttribute("tabindex", "0");
  const beforeSplit = Number(await settingsSplitter.getAttribute("aria-valuenow"));
  await settingsSplitter.focus();
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(async () => Number(await settingsSplitter.getAttribute("aria-valuenow")))
    .toBeGreaterThan(beforeSplit);
  await page.keyboard.press("Home");
  await expect(
    settings.locator('.nl-settings-pane[data-settings-panel="tabs"]'),
  ).not.toHaveAttribute("data-settings-resized", "true");

  // Switch root pipe to flow:tabs -> settings embed exposes real tablist/tab/tabpanel semantics.
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  await settings.locator('input[type="radio"][data-settings-field="flow"][value="tabs"]').check();
  await page.waitForTimeout(140);
  const tabsStrip = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-strip");
  await expect(tabsStrip).toHaveAttribute("role", "tablist");
  const selectedTab = tabsStrip.locator('[role="tab"][aria-selected="true"]');
  await expect(selectedTab).toHaveAttribute("tabindex", "0");
  const selectedControls = await selectedTab.getAttribute("aria-controls");
  expect(selectedControls).toBeTruthy();
  await expect(page.locator(`#${selectedControls}`)).toHaveAttribute("role", "tabpanel");
  await expect(page.locator(`#${selectedControls}`)).toHaveAttribute(
    "aria-labelledby",
    (await selectedTab.getAttribute("id"))!,
  );
  await selectedTab.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(80);
  await expect(tabsStrip.locator('[role="tab"][aria-selected="true"]')).toBeFocused();
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  await settings.locator('input[type="radio"][data-settings-field="flow"][value="scroll"]').check();
  await page.waitForTimeout(120);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);

  // Dragging announces target/action in the polite live region; Escape clears it.
  const sourceHeader = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  const symbols = (await page.locator('.nl-pane[data-pane-id="symbols"]').boundingBox())!;
  await page.mouse.move(sourceHeader.x + 20, sourceHeader.y + sourceHeader.height / 2);
  await page.mouse.down();
  await page.mouse.move(sourceHeader.x + 36, sourceHeader.y + sourceHeader.height / 2 + 6, { steps: 3 });
  await page.mouse.move(symbols.x + symbols.width / 2, symbols.y + symbols.height * 0.78, { steps: 10 });
  await expect
    .poll(() => page.locator(".nl-live-region").textContent())
    .toMatch(/pipe|分组|group/i);
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-live-region")).toHaveText("");
});

test("single tabs bar uses seeded OKLCH group hues and nested leaf drags stay in their pipe", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  await settings
    .locator('input[type="radio"][data-settings-field="singleTabsBar"][value="true"]')
    .check();
  await page.waitForTimeout(120);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const singleBar = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip');
  // Fallback groups get a deterministic hue from the stable pipe.id seed;
  // explicit Pipe.color keeps overriding --nl-group-color.
  const hueState = await page.evaluate(() => {
    const read = (id: string) => {
      const wrap = document.querySelector<HTMLElement>(
        `[data-single-tab-group-wrap="${id}"]`,
      )!;
      return {
        hue: wrap.style.getPropertyValue("--nl-group-hue").trim(),
        color: wrap.style.getPropertyValue("--nl-group-color").trim(),
      };
    };
    return { column: read("pipe-column"), notes: read("pipe-notes"), editors: read("editors") };
  });
  expect(hueState.column.hue).toMatch(/^\d+(\.\d+)?$/);
  expect(Number(hueState.column.hue)).toBeGreaterThanOrEqual(0);
  expect(Number(hueState.column.hue)).toBeLessThan(360);
  expect(hueState.notes.hue).toMatch(/^\d+(\.\d+)?$/);
  expect(hueState.column.hue).not.toBe(hueState.notes.hue);
  expect(hueState.editors.color).toBe("#4aa8ff");
  expect(hueState.editors.hue).toBe("");

  const before = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const pipeCount = Object.values(doc.nodes).filter((node) => node.kind === "pipe").length;
    return { rootChildren: [...root.children], pipeCount };
  });
  const leaf = singleBar.locator('.nl-single-tab-leaf[data-child-id="editor-model"]');
  await leaf.scrollIntoViewIfNeeded();
  const box = (await leaf.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, { steps: 4 });
  await page.waitForTimeout(80);
  await expect(page.locator('.nl-drop-line[data-drop-scope="single"]')).toHaveCount(1);
  await page.mouse.up();
  await page.waitForTimeout(140);
  const afterNested = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const editors = doc.nodes.editors as { children: string[] };
    const positions = {} as Record<string, string | undefined>;
    const walk = (id: string, parent?: string) => {
      positions[id] = parent;
      const node = doc.nodes[id];
      if (node?.kind === "pipe") for (const child of node.children) walk(child, id);
    };
    const root = doc.nodes.root as { children: string[] };
    for (const child of root.children) walk(child, "root");
    const pipeCount = Object.values(doc.nodes).filter((node) => node.kind === "pipe").length;
    return {
      rootChildren: [...root.children],
      editorsChildren: [...editors.children],
      parent: positions["editor-model"],
      pipeCount,
    };
  });
  expect(afterNested.parent).toBe("editors");
  expect(afterNested.rootChildren).toEqual(before.rootChildren);
  expect(afterNested.editorsChildren).toEqual(["editor-inspect", "editor-model", "editor-tests"]);
  expect(afterNested.pipeCount).toBe(before.pipeCount);
  // The hue for an uncoloured group survives strip rebuilds.
  await singleBar.locator('[data-single-tab-group="pipe-notes"]').click();
  await page.waitForTimeout(120);
  const hueAfter = await page
    .locator('[data-single-tab-group-wrap="pipe-notes"]')
    .evaluate((wrap) => (wrap as HTMLElement).style.getPropertyValue("--nl-group-hue").trim());
  expect(hueAfter).toBe(hueState.notes.hue);
});

test("single tabs bar drags pipe headers, long-presses pipe settings, and animates collapse with camera motion", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  await settings
    .locator('input[type="radio"][data-settings-field="singleTabsBar"][value="true"]')
    .check();
  await page.waitForTimeout(120);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const singleBar = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip');
  const sourceHeader = singleBar.locator('[data-single-tab-group="pipe-source"]');
  const graphHeader = singleBar.locator('[data-single-tab-group="pipe-graph"]');
  await graphHeader.scrollIntoViewIfNeeded();
  const sourceBox = (await sourceHeader.boundingBox())!;
  const graphBox = (await graphHeader.boundingBox())!;
  await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sourceBox.x + sourceBox.width / 2 - 10, sourceBox.y + sourceBox.height / 2, {
    steps: 3,
  });
  await page.mouse.move(graphBox.x + 6, graphBox.y + graphBox.height / 2, {
    steps: 10,
  });
  await page.waitForTimeout(80);
  await expect(page.locator('.nl-drop-line[data-drop-scope="single"]')).toHaveCount(1);
  const dropLine = await page.locator('.nl-drop-line[data-drop-scope="single"]').evaluate((line) => {
    const el = line as HTMLElement;
    return {
      kind: el.dataset.dropKind,
      pipe: el.dataset.dropPipeId,
      index: el.dataset.dropIndex,
    };
  });
  expect(dropLine.kind).toBe("strip");
  expect(dropLine.pipe).toBe("root");
  await page.mouse.up();
  await page.waitForTimeout(160);
  expect(await page.evaluate(() => {
    const root = window.__niriDemo.doc().nodes.root as { children: string[] };
    return root.children.slice(0, 2);
  })).toEqual(["pipe-source", "pipe-graph"]);

  // Long-press (hold without moving) on a group header enters that pipe's
  // runtime settings panel; it does not collapse the group or edit the doc.
  const docBefore = await page.evaluate(() => window.__niriDemo.serialize());
  await graphHeader.scrollIntoViewIfNeeded();
  const lpBox = (await graphHeader.boundingBox())!;
  await page.mouse.move(lpBox.x + lpBox.width / 2, lpBox.y + lpBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(620);
  await page.mouse.up();
  await page.waitForTimeout(160);
  const graphSettings = page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings');
  await expect(graphSettings).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(docBefore);
  await expect(
    singleBar.locator('[data-single-tab-group-wrap="pipe-graph"]'),
  ).toHaveAttribute("data-collapsed", "false");
  await expect(graphSettings.locator('[data-settings-embed-tab].is-active')).toBeFocused();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  await expect(singleBar.locator('[data-single-tab-group="pipe-graph"]')).toBeFocused();

  // Collapse animation applies only to the toggled group, and follows the
  // existing camera-motion switch (data-camera-motion=off disables it).
  await singleBar.locator('[data-single-tab-group="pipe-graph"]').click();
  await page.waitForTimeout(30);
  const animOn = await page.evaluate(() => {
    const wrap = document.querySelector<HTMLElement>(
      '[data-single-tab-group-wrap="pipe-graph"]',
    )!;
    const proxy = wrap.querySelector<HTMLElement>(".nl-single-tab-proxy")!;
    return {
      animate: wrap.dataset.singleTabAnimate,
      proxyAnimation: getComputedStyle(proxy).animationName,
    };
  });
  expect(animOn.animate).toBe("collapse");
  expect(animOn.proxyAnimation).toContain("nl-single-tab-collapse");
  expect(await page.evaluate(() => document.querySelector<HTMLElement>(".nl-root")!.dataset.cameraMotion)).toBe("on");
  await page.evaluate(() => window.__niriDemo.handle.controls.setCameraAnimation(false));
  const animOff = await page.evaluate(() => {
    const proxy = document.querySelector<HTMLElement>(
      '[data-single-tab-group-wrap="pipe-graph"] .nl-single-tab-proxy',
    )!;
    const chevron = document.querySelector<HTMLElement>(
      '[data-single-tab-group-wrap="pipe-graph"] .nl-single-tab-group-chevron',
    )!;
    return {
      proxyAnimation: getComputedStyle(proxy).animationName,
      chevronAnimation: getComputedStyle(chevron).animationName,
      motion: document.querySelector<HTMLElement>(".nl-root")!.dataset.cameraMotion,
    };
  });
  expect(animOff.motion).toBe("off");
  expect(animOff.proxyAnimation).toBe("none");
  expect(animOff.chevronAnimation).toBe("none");
});

test("settings rebuilds preserve focus for field changes and tree disclosures", async ({ page }) => {
  await open(page);
  const settings = await openRootSettings(page);
  await expect(settings.locator('[data-settings-embed-tab].is-active')).toBeFocused();
  const fieldsTab = settings.locator('[data-settings-embed-tab="fields"]');
  await fieldsTab.click();
  await expect(fieldsTab).toBeFocused();
  const flowRadio = settings.locator('input[type="radio"][data-settings-field="flow"][value="tabs"]');
  await flowRadio.check();
  await page.waitForTimeout(80);
  await expect(flowRadio).toBeChecked();
  await expect
    .poll(() => page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      return {
        field: active?.dataset.settingsField ?? null,
        value: (active as HTMLInputElement | null)?.value ?? null,
      };
    }))
    .toEqual({ field: "flow", value: "tabs" });

  const tabsTab = settings.locator('[data-settings-embed-tab="tabs"]');
  await tabsTab.click();
  const treeToggle = settings.locator('[data-settings-tree-toggle="pipe-column"]');
  await treeToggle.click();
  await page.waitForTimeout(80);
  await expect(treeToggle).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.settingsTreeToggle ?? null))
    .toBe("pipe-column");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  await expect(settings).toHaveCount(0);
  await expect(
    page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label'),
  ).toBeFocused();
});

test("global timing fields: detectors sync values and govern double-click and long-press", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const dcInput = settings.locator('input[data-settings-field="doubleClickInterval"]');
  const lpInput = settings.locator('input[data-settings-field="longPressDuration"]');
  await expect(dcInput).toHaveValue("200");
  await expect(lpInput).toHaveValue("500");
  await expect(settings.locator('[data-settings-detector="doubleClickInterval"]')).toBeVisible();
  await expect(settings.locator('[data-settings-detector="longPressDuration"]')).toBeVisible();

  const detectorBox = async (kind: string) => {
    const detector = settings.locator(`[data-settings-detector="${kind}"]`);
    await detector.scrollIntoViewIfNeeded();
    return (await detector.boundingBox())!;
  };
  const doubleClickSample = async (gap: number) => {
    const box = await detectorBox("doubleClickInterval");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(gap);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(60);
  };
  await doubleClickSample(80);
  await doubleClickSample(100);
  await doubleClickSample(120);
  const dcAvg = Number(await dcInput.inputValue());
  expect(dcAvg).toBeGreaterThanOrEqual(78);
  expect(dcAvg).toBeLessThanOrEqual(122);
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { doubleClickInterval?: number }).doubleClickInterval),
  ).toBe(dcAvg);
  await expect(settings.locator('[data-settings-detector="doubleClickInterval"]')).toHaveClass(
    /is-recorded/,
  );

  // Manual input change updates the global document field.
  await dcInput.fill("120");
  await dcInput.press("Enter");
  await page.waitForTimeout(100);
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { doubleClickInterval?: number }).doubleClickInterval),
  ).toBe(120);

  const lpDetector = settings.locator('[data-settings-detector="longPressDuration"]');
  await lpDetector.scrollIntoViewIfNeeded();
  const lpBox = (await lpDetector.boundingBox())!;
  await page.mouse.move(lpBox.x + lpBox.width / 2, lpBox.y + lpBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(160);
  // Shape/recorded state only changes after release.
  await expect(lpDetector).not.toHaveClass(/is-recorded/);
  await page.mouse.up();
  await page.waitForTimeout(80);
  await expect(settings.locator('[data-settings-detector="longPressDuration"]')).toHaveClass(
    /is-recorded/,
  );
  const firstHold = Number(await lpInput.inputValue());
  expect(firstHold).toBeGreaterThanOrEqual(120);
  expect(firstHold).toBeLessThanOrEqual(260);
  await settings.locator('[data-settings-detector="longPressDuration"]').scrollIntoViewIfNeeded();
  const lpBox2 = (await settings.locator('[data-settings-detector="longPressDuration"]').boundingBox())!;
  await page.mouse.move(lpBox2.x + lpBox2.width / 2, lpBox2.y + lpBox2.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(220);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const avgHold = Number(await lpInput.inputValue());
  expect(avgHold).toBeGreaterThan(firstHold - 10);
  expect(
    await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { longPressDuration?: number }).longPressDuration),
  ).toBe(avgHold);

  // Set explicit values, close settings, and verify gestures honor them.
  await settings.locator('input[data-settings-field="doubleClickInterval"]').fill("120");
  await settings.locator('input[data-settings-field="doubleClickInterval"]').press("Enter");
  await settings.locator('input[data-settings-field="longPressDuration"]').fill("200");
  await settings.locator('input[data-settings-field="longPressDuration"]').press("Enter");
  await page.waitForTimeout(100);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);

  const header = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  const hx = header.x + 40;
  const hy = header.y + header.height / 2;
  // Two clicks farther apart than 120ms are not a double-click.
  await page.mouse.click(hx, hy);
  await page.waitForTimeout(240);
  await page.mouse.click(hx, hy);
  await page.waitForTimeout(80);
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);
  await page.waitForTimeout(160);
  // Two clicks inside the 120ms interval trigger the title double-click fill.
  await page.mouse.click(hx, hy);
  await page.waitForTimeout(30);
  await page.mouse.click(hx, hy);
  await expect(page.locator(".nl-root")).toHaveClass(/is-fill-active/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);

  // Mouse long-press on a splitter uses the 200ms global duration.
  const splitter = (await page.locator('.nl-pipe[data-node-id="pipe-source"] .nl-splitter').first().boundingBox())!;
  await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(320);
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => (window.__niriDemo.doc().nodes["pipe-source"] as any).resizeMode))
    .toBe("split");
});


test("settings pipe preserves scroll on updates, syncs active tab while scrolling, and follows flow:tabs", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const innerBody = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body");
  // Change a field while scrolled down inside fields: the rebuild must
  // preserve the viewport (no snap back to the start of settings).
  const before = await innerBody.evaluate((el) => {
    el.scrollTop = 220;
    return el.scrollTop;
  });
  expect(before).toBeGreaterThan(120);
  const dcInput = settings.locator('input[data-settings-field="doubleClickInterval"]');
  await dcInput.evaluate((el, value) => {
    (el as HTMLInputElement).value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, "230");
  await expect
    .poll(() =>
      page.evaluate(() => (window.__niriDemo.doc().nodes.root as { doubleClickInterval?: number }).doubleClickInterval),
    )
    .toBe(230);
  await page.waitForTimeout(80);
  const after = await settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body").evaluate((el) => el.scrollTop);
  expect(Math.abs(after - before)).toBeLessThan(3);

  // Scroll-spy: moving through the settings pipe updates the active bottom tab.
  const scrollToPanel = async (tab: string) => {
    await settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body").evaluate((body, id) => {
      const pane = body.querySelector<HTMLElement>(`.nl-settings-pane[data-settings-panel="${id}"]`)!;
      const bodyRect = body.getBoundingClientRect();
      const paneRect = pane.getBoundingClientRect();
      body.scrollTop += paneRect.top - bodyRect.top;
    }, tab);
    await page.waitForTimeout(80);
  };
  await scrollToPanel("keys");
  await expect(settings.locator('[data-settings-embed-tab="keys"]')).toHaveClass(/is-active/);
  await expect(settings.locator('[data-settings-panel="keys"]')).toHaveClass(/is-settings-focus/);
  await settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(80);
  await expect(settings.locator('[data-settings-embed-tab="import"]')).toHaveClass(/is-active/);

  // flow:tabs on the configured pipe switches the embedded settings pipe to
  // the same tabs presentation while keeping the current visible pane and its
  // relative scroll offset instead of jumping to another pane.
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const beforeFlowSwitch = await settings
    .locator(".nl-pipe-settings-pipe > .nl-pipe-body")
    .evaluate((body) => {
      const pane = body.querySelector<HTMLElement>(
        '.nl-settings-pane[data-settings-panel="fields"]',
      )!;
      const delta = pane.getBoundingClientRect().top - body.getBoundingClientRect().top;
      body.scrollTop += delta + 320;
      return { relative: 320 };
    });
  await page.waitForTimeout(80);
  const setFlow = async (value: "scroll" | "tabs") => {
    await settings
      .locator(`input[type="radio"][data-settings-field="flow"][value="${value}"]`)
      .evaluate((el) => {
        const input = el as HTMLInputElement;
        input.checked = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    await page.waitForTimeout(140);
  };
  await setFlow("tabs");
  const inner = settings.locator(".nl-pipe-settings-pipe");
  await expect(inner).toHaveAttribute("data-flow-mode", "tabs");
  await expect(settings.locator('[data-settings-panel="fields"]')).toBeVisible();
  await expect(settings.locator('[data-settings-embed-tab="fields"]')).toHaveClass(/is-active/);
  await expect(settings.locator('[data-settings-panel="keys"]')).toBeHidden();
  await expect(settings.locator(".nl-settings-pane.is-tab-hidden")).toHaveCount(5);
  const tabsOffset = await settings
    .locator(".nl-pipe-settings-pipe > .nl-pipe-body")
    .evaluate((body) => body.scrollTop);
  expect(Math.abs(tabsOffset - beforeFlowSwitch.relative)).toBeLessThan(10);
  // Explicit tab chip clicks in tabs mode jump that pane to its top.
  await settings.locator('[data-settings-embed-tab="keys"]').click();
  await expect(settings.locator('[data-settings-panel="keys"]')).toBeVisible();
  await expect(settings.locator('[data-settings-panel="fields"]')).toBeHidden();
  await expect(settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body")).toHaveJSProperty(
    "scrollTop",
    0,
  );
  // Back to scroll restores all stacked panes and keeps the same visual spot.
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const tabsVisual = await settings
    .locator(".nl-pipe-settings-pipe > .nl-pipe-body")
    .evaluate((body) => {
      body.scrollTop = 260;
      const pane = body.querySelector<HTMLElement>('.nl-settings-pane[data-settings-panel="fields"]')!;
      return pane.getBoundingClientRect().top - body.getBoundingClientRect().top;
    });
  await setFlow("scroll");
  await expect(inner).toHaveAttribute("data-flow-mode", "scroll");
  await expect(settings.locator(".nl-settings-pane.is-tab-hidden")).toHaveCount(0);
  await expect(settings.locator('[data-settings-embed-tab="fields"]')).toHaveClass(/is-active/);
  const scrollState = await settings
    .locator(".nl-pipe-settings-pipe > .nl-pipe-body")
    .evaluate((body) => {
      const pane = body.querySelector<HTMLElement>('.nl-settings-pane[data-settings-panel="fields"]')!;
      return {
        scrollTop: body.scrollTop,
        visual: pane.getBoundingClientRect().top - body.getBoundingClientRect().top,
      };
    });
  expect(scrollState.scrollTop).toBeGreaterThan(260);
  expect(Math.abs(scrollState.visual - tabsVisual)).toBeLessThan(12);
});


test("root settings strip reset-all button restores the scenario seed; pane types render builtin then host rows", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  const rows = settings.locator('[data-pane-type-row]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute("data-pane-type-row", "builtin");
  await expect(rows.nth(1)).toHaveAttribute("data-pane-type-row", "host");
  const builtinValues = await rows
    .nth(0)
    .locator('input[type="radio"][data-settings-field="newPaneType"]')
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  expect(builtinValues).toEqual(["shell", "blank", "iframe"]);
  const hostValues = await rows
    .nth(1)
    .locator('input[type="radio"][data-settings-field="newPaneType"]')
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  expect(hostValues.slice(0, 3)).toEqual(["graph", "code", "list"]);
  // Toolbar add select mirrors the same ordering (builtin first, then host).
  const toolbarValues = await page
    .locator("#add-kind-select option")
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
  expect(toolbarValues.slice(0, 3)).toEqual(["shell", "blank", "iframe"]);
  expect(toolbarValues.slice(3, 6)).toEqual(["graph", "code", "list"]);

  const reset = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-reset-all");
  await expect(reset).toHaveText("Reset all");
  // Mutate the doc, then reset restores the scenario seed and keeps the panel usable.
  await page.keyboard.press("Escape");
  const seedCount = await page.locator(".nl-pane:not(.nl-settings-pane)").count();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(120);
  await expect.poll(() => page.locator(".nl-pane:not(.nl-settings-pane)").count()).toBe(seedCount + 1);
  await openRootSettings(page);
  await page.locator(".nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-reset-all").click();
  await expect(page.locator("#status-command")).toContainText("reset ·");
  await expect.poll(() => page.locator(".nl-pane:not(.nl-settings-pane)").count()).toBe(seedCount);
  // Restore factory is an undoable primitive: undo restores the mutated layout,
  // redo applies the seed again, and the operation did not wipe history.
  const entriesAfterReset = await page.evaluate(() => window.__niriDemo.history.entries.length);
  expect(entriesAfterReset).toBeGreaterThan(1);
  await page.evaluate(() => window.__niriDemo.runAction("undo"));
  await expect.poll(() => page.locator(".nl-pane:not(.nl-settings-pane)").count()).toBe(seedCount + 1);
  await page.evaluate(() => window.__niriDemo.runAction("redo"));
  await expect.poll(() => page.locator(".nl-pane:not(.nl-settings-pane)").count()).toBe(seedCount);
});


test("merged preferences tab edits layout fields and doc.ui appearance/flush/fullPage", async ({
  page,
}) => {
  await open(page);
  const beforeLayout = JSON.parse(await page.evaluate(() => window.__niriDemo.layoutJson())) as Record<
    string,
    unknown
  >;
  const settings = await openRootSettings(page);
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const pane = settings.locator('.nl-settings-pane[data-settings-panel="fields"]');
  const form = pane.locator(".nl-pipe-settings-form");
  await expect(form).toBeVisible();
  const prefs = pane.locator('[data-settings-preferences="host"]');
  await expect(prefs).toBeVisible();
  // Demo host preferences live directly inside the single flat pipe form
  // (root only) without a separate heading/note panel; preference controls
  // with two options are radio groups, not selects.
  await expect(prefs.locator("xpath=ancestor::form")).toHaveAttribute(
    "data-settings-form",
    "pipe",
  );
  await expect(settings.locator("fieldset")).toHaveCount(0);
  await expect(pane.locator(".preferences-panel")).toHaveCount(0);
  await expect(pane.locator(".preferences-heading")).toHaveCount(0);
  await expect(pane.locator(".preferences-note")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Demo preferences");
  await expect(prefs.locator(".nl-pipe-settings-field")).toHaveCount(7);
  await expect(prefs.locator('select[data-preference="dragPreview"]')).toHaveCount(0);
  await expect(prefs.locator('select[data-preference="shellEditor"]')).toHaveCount(0);
  await expect(prefs.locator('input[type="radio"][data-preference="dragPreview"]')).toHaveCount(2);
  await expect(prefs.locator('input[type="radio"][data-preference="shellEditor"]')).toHaveCount(2);
  await expect(prefs.locator('select[data-preference]')).toHaveCount(3);
  await expect(prefs.locator('[data-preference="theme"]')).toBeVisible();
  await expect(prefs.locator('[data-preference="flush"]')).not.toBeChecked();
  await expect(prefs.locator('[data-preference="fullPage"]')).not.toBeChecked();
  await prefs.locator('select[data-preference="theme"]').selectOption("warm");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "warm");
  await prefs.locator('select[data-preference="density"]').selectOption("compact");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await prefs.locator('input[type="radio"][data-preference="dragPreview"][value="element"]').check();
  await prefs.locator('input[type="radio"][data-preference="shellEditor"][value="plain"]').check();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.doc().ui)).toMatchObject({
    theme: "warm",
    density: "compact",
    dragPreview: "element",
    shellEditor: "plain",
  });
  // No legacy per-preference host keys are written anymore.
  for (const key of ["theme", "density", "dragPreview", "shellEditor", "flush", "overflow"]) {
    expect(
      await page.evaluate((name) => localStorage.getItem(`niri-layout-demo/${name}`), key),
    ).toBeNull();
  }
  await prefs.locator('[data-preference="flush"]').check();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.handle.layout.options.padding)).toBe(0);
  await expect.poll(() =>
    page.evaluate(() => window.__niriDemo.handle.layout.options.scrollPadding),
  ).toBe(0);
  await expect(page.locator("#layout")).toHaveAttribute("data-flush", "true");
  await prefs.locator('[data-preference="fullPage"]').check();
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  const fullPage = await page.locator("#layout").evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      position: style.position,
      overflow: style.overflow,
      width: rect.width,
      height: rect.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
  expect(fullPage.position).toBe("fixed");
  expect(fullPage.overflow).toBe("clip");
  expect(Math.abs(fullPage.width - fullPage.viewportWidth)).toBeLessThan(1);
  expect(Math.abs(fullPage.height - fullPage.viewportHeight)).toBeLessThan(1);
  // UI preferences now live in LayoutDoc.ui; export has no top-level preferences.
  const afterLayout = JSON.parse(await page.evaluate(() => window.__niriDemo.layoutJson())) as Record<
    string,
    unknown
  >;
  expect(afterLayout.ui).toEqual({
    theme: "warm",
    density: "compact",
    dragPreview: "element",
    shellEditor: "plain",
    flush: true,
    fullPage: true,
  });
  const withoutUi = (doc: Record<string, unknown>) => {
    const copy = { ...doc };
    delete copy.ui;
    return copy;
  };
  expect(withoutUi(afterLayout)).toEqual(withoutUi(beforeLayout));
  const exported = JSON.parse(await page.evaluate(() => window.__niriDemo.serialize()));
  expect(exported.ui).toMatchObject({
    theme: "warm",
    density: "compact",
    dragPreview: "element",
    shellEditor: "plain",
    flush: true,
    fullPage: true,
  });
  expect(exported.preferences).toBeUndefined();
  // Turning flush off restores default spacing.
  await prefs.locator('[data-preference="flush"]').uncheck();
  await expect.poll(() =>
    page.evaluate(() => window.__niriDemo.handle.layout.options.padding),
  ).toBeGreaterThan(0);
  // Flush toggles update geometry options synchronously, not on a later render.
  const immediateOn = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-preference="flush"]')!;
    input.click();
    const demo = window.__niriDemo;
    return {
      flush: demo.doc().ui?.flush ?? false,
      padding: demo.handle.layout.options.padding,
      scrollPadding: demo.handle.layout.options.scrollPadding,
    };
  });
  expect(immediateOn).toEqual({ flush: true, padding: 0, scrollPadding: 0 });
  const immediateOff = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-preference="flush"]')!;
    input.click();
    const demo = window.__niriDemo;
    return {
      flush: demo.doc().ui?.flush ?? false,
      padding: demo.handle.layout.options.padding,
      scrollPadding: demo.handle.layout.options.scrollPadding,
    };
  });
  expect(immediateOff.flush).toBe(false);
  expect(immediateOff.padding).toBeGreaterThan(0);
  expect(immediateOff.scrollPadding).toBeGreaterThan(0);
});


test("input priority routes shortcuts/gestures between layout, host and pane; persisted on the doc", async ({
  page,
}) => {
  await open(page);
  const settings = await openRootSettings(page);
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const shortSelect = settings.locator('select[data-settings-field="inputPriorityShortcuts"]');
  const gestureSelect = settings.locator('select[data-settings-field="inputPriorityGestures"]');
  await expect(shortSelect).toHaveValue("layout>pane>host");
  await expect(gestureSelect).toHaveValue("layout>pane>host");
  expect(await shortSelect.locator("option").evaluateAll((opts) => opts.length)).toBe(6);
  await shortSelect.selectOption("host>layout>pane");
  await gestureSelect.selectOption("pane>layout>host");
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as { inputPriority?: unknown }).inputPriority)).toEqual({
    shortcuts: ["host", "layout", "pane"],
    gestures: ["pane", "layout", "host"],
  });
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toContain(
    '"inputPriority":{"shortcuts":["host","layout","pane"],"gestures":["pane","layout","host"]}',
  );
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  // Host-first shortcuts leave Alt+ArrowLeft unprevented (browser Back wins);
  // F5 is never intercepted. Layout-first default claims Alt+ArrowLeft.
  await page.evaluate(() => {
    const probe: Array<{ key: string; prevented: boolean }> = [];
    (window as unknown as { __keyProbe: typeof probe }).__keyProbe = probe;
    window.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft" || event.key === "F5") {
        probe.push({ key: event.key, prevented: event.defaultPrevented });
      }
    });
    window.__niriDemo.handle.layout.invalidate();
  });
  await page.locator(".nl-pane[data-pane-id=graph] .nl-pane-header").click({ position: { x: 12, y: 10 } });
  const activeBefore = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((l) => l.id === doc.activeLayerId)?.activePaneId ?? null;
  });
  await page.keyboard.press("Alt+ArrowLeft");
  const hostProbe = await page.evaluate(() => {
    const probe = (window as unknown as { __keyProbe: Array<{ key: string; prevented: boolean }> }).__keyProbe;
    const synthetic = new KeyboardEvent("keydown", { key: "F5", bubbles: true, cancelable: true });
    document.body.dispatchEvent(synthetic);
    return { probe, f5Prevented: synthetic.defaultPrevented };
  });
  expect(hostProbe.probe.find((item) => item.key === "ArrowLeft")).toEqual({
    key: "ArrowLeft",
    prevented: false,
  });
  expect(hostProbe.f5Prevented).toBe(false);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      return doc.layers.find((l) => l.id === doc.activeLayerId)?.activePaneId ?? null;
    }),
  ).toBe(activeBefore);

  // Pane-first shortcuts/gestures: demo/layout shortcuts are skipped and
  // pointerdown inside pane content is not activated by the layout adapter.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "setInputPriority",
      inputPriority: { shortcuts: ["pane", "layout", "host"], gestures: ["pane", "layout", "host"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  const nodeCount = () => page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length);
  const beforeAdd = await nodeCount();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(100);
  expect(await nodeCount()).toBe(beforeAdd);
  // Host-first gestures: dragging a pane header does not start a layout drag.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "setInputPriority",
      inputPriority: { shortcuts: ["layout", "pane", "host"], gestures: ["host", "layout", "pane"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  const symbolsHeader = (await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header').boundingBox())!;
  await page.mouse.move(symbolsHeader.x + 20, symbolsHeader.y + symbolsHeader.height / 2);
  await page.mouse.down();
  await page.mouse.move(symbolsHeader.x + 40, symbolsHeader.y - 10, { steps: 4 });
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator(".nl-root.is-dragging")).toHaveCount(0);
  await page.mouse.up();

  // Restore default layout-first: Alt+t works and Alt+ArrowLeft is prevented.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "setInputPriority",
      inputPriority: { shortcuts: ["layout", "pane", "host"], gestures: ["layout", "pane", "host"] },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.locator(".nl-pane[data-pane-id=graph] .nl-pane-header").click({ position: { x: 12, y: 10 } });
  await page.keyboard.press("Alt+t");
  await expect.poll(nodeCount).toBe(beforeAdd + 1);
  await page.keyboard.press("Alt+ArrowLeft");
  expect(
    await page.evaluate(() => {
      const probe = (window as unknown as { __keyProbe: Array<{ key: string; prevented: boolean }> }).__keyProbe;
      return probe.filter((item) => item.key === "ArrowLeft").at(-1);
    }),
  ).toEqual({ key: "ArrowLeft", prevented: true });
});

test("root settings remembers its scroll position across close/switch/reopen", async ({ page }) => {
  await open(page);
  const rootLabel = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label');
  await rootLabel.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  const scrollBody = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body");
  const target = await scrollBody.evaluate((el) => {
    const max = el.scrollHeight - el.clientHeight;
    const next = Math.min(max, 240);
    el.scrollTop = next;
    return next;
  });
  expect(target).toBeGreaterThan(100);
  await page.waitForTimeout(280);
  await rootLabel.click();
  await expect(settings).toHaveCount(0);
  // Open another pipe's settings in between, then reopen root.
  const nestedLabel = page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label');
  await page.waitForTimeout(280);
  await nestedLabel.click();
  await expect(page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings')).toBeVisible();
  await page.waitForTimeout(280);
  await nestedLabel.click();
  await page.waitForTimeout(280);
  await rootLabel.click();
  await expect(settings).toBeVisible();
  const restored = await settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body").evaluate((el) => el.scrollTop);
  expect(Math.abs(restored - target)).toBeLessThan(4);
  // An explicit tab jump (import) still scrolls to its target instead of
  // blindly restoring the old offset.
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await page.evaluate(() => window.__niriDemo.runAction("import"));
  await expect(page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings')).toBeVisible();
});


test("settings pipe tabs bar follows target pipe stripPosition top/left/right", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__niriDemo.handle.overlays.openPipeSettings("root"));
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  const inner = settings.locator(".nl-pipe-settings-pipe");
  await expect(inner).toHaveAttribute("data-strip-position", "bottom");
  for (const pos of ["top", "left", "right", "bottom"] as const) {
    await page.evaluate((nextPos) => {
      const demo = window.__niriDemo;
      demo.history.apply({ type: "setPipeTraits", pipeId: "root", patches: [{ trait: "stripPosition", value: nextPos }] });
      demo.handle.layout.update(demo.history.doc);
    }, pos);
    await expect(inner).toHaveAttribute("data-strip-position", pos);
    await page.waitForTimeout(80);
    const metrics = await inner.evaluate((node) => {
      const strip = node.querySelector(":scope > .nl-pipe-strip") as HTMLElement;
      const body = node.querySelector(":scope > .nl-pipe-body") as HTMLElement;
      const tabs = strip.querySelector(".nl-pipe-strip-tabs") as HTMLElement;
      const chipRects = Array.from(strip.querySelectorAll<HTMLElement>("[data-settings-embed-tab]"))
        .slice(0, 2)
        .map((chip) => {
          const rect = chip.getBoundingClientRect();
          return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        });
      const reset = strip.querySelector<HTMLElement>(".nl-settings-reset-all")?.getBoundingClientRect().toJSON() ?? null;
      const r = node.getBoundingClientRect();
      const s = strip.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      return {
        dir: getComputedStyle(node).flexDirection,
        tabsDir: getComputedStyle(tabs).flexDirection,
        inner: [r.left, r.top, r.right, r.bottom],
        strip: [s.left, s.top, s.right, s.bottom, s.width, s.height],
        body: [b.left, b.top, b.right, b.bottom],
        chipRects,
        reset,
      };
    });
    if (pos === "left" || pos === "right") {
      expect(metrics.dir).toBe("row");
      expect(metrics.tabsDir).toBe("column");
      expect(metrics.strip[4]!).toBeGreaterThan(28);
      expect(metrics.strip[4]!).toBeLessThan(48);
      expect(metrics.strip[5]!).toBeGreaterThan(200);
      if (pos === "left") {
        expect(Math.abs(metrics.strip[0]! - metrics.inner[0]!)).toBeLessThanOrEqual(3);
        expect(metrics.body[0]!).toBeGreaterThanOrEqual(metrics.strip[2]! - 1);
      } else {
        expect(Math.abs(metrics.strip[2]! - metrics.inner[2]!)).toBeLessThanOrEqual(3);
        expect(metrics.body[2]!).toBeLessThanOrEqual(metrics.strip[0]! + 1);
      }
      expect(metrics.chipRects[1]!.top).toBeGreaterThan(metrics.chipRects[0]!.top + 10);
      expect(Math.abs(metrics.chipRects[1]!.left - metrics.chipRects[0]!.left)).toBeLessThan(2);
      if (metrics.reset) {
        expect(metrics.reset!.left).toBeGreaterThanOrEqual(metrics.strip[0]! - 1);
        expect(metrics.reset!.right).toBeLessThanOrEqual(metrics.strip[2]! + 1);
        expect(metrics.reset!.bottom).toBeLessThanOrEqual(metrics.strip[3]! + 1);
      }
    } else {
      expect(metrics.dir).toBe("column");
      expect(metrics.tabsDir).toBe("row");
      expect(metrics.strip[5]!).toBeGreaterThan(28);
      expect(metrics.strip[5]!).toBeLessThan(48);
      expect(metrics.strip[4]!).toBeGreaterThan(200);
      if (pos === "top") {
        expect(Math.abs(metrics.strip[1]! - metrics.inner[1]!)).toBeLessThanOrEqual(3);
        expect(metrics.body[1]!).toBeGreaterThanOrEqual(metrics.strip[3]! - 1);
      } else {
        expect(Math.abs(metrics.strip[3]! - metrics.inner[3]!)).toBeLessThanOrEqual(3);
        expect(metrics.body[3]!).toBeLessThanOrEqual(metrics.strip[1]! + 1);
      }
      expect(metrics.chipRects[1]!.left).toBeGreaterThan(metrics.chipRects[0]!.left + 10);
    }
  }
  // Side tabs remain interactive in tabs mode: keyboard navigation follows axis.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "setPipeTraits", pipeId: "root", patches: [{ trait: "stripPosition", value: "left" }, { trait: "flow", value: "tabs" }] });
    demo.handle.layout.update(demo.history.doc);
  });
  await expect(inner).toHaveAttribute("data-strip-position", "left");
  await expect(inner).toHaveAttribute("data-flow-mode", "tabs");
  await settings.locator('[data-settings-embed-tab="tabs"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect(settings.locator('[data-settings-panel="layers"]')).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(settings.locator('[data-settings-panel="fields"]')).toBeVisible();
  // Root settings panel is anchored immediately after the left strip (not
  // packed to the right edge like before).
  const anchored = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.nl-layer.is-active .nl-pipe.is-root')!;
    const strip = root.querySelector<HTMLElement>(":scope > .nl-pipe-strip")!;
    const panel = root.querySelector<HTMLElement>(":scope > .nl-pipe-settings")!;
    const a = strip.getBoundingClientRect();
    const b = panel.getBoundingClientRect();
    return { gap: b.left - a.right, panelLeft: b.left, rootWidth: root.getBoundingClientRect().width };
  });
  expect(Math.abs(anchored.gap)).toBeLessThanOrEqual(2);
  expect(anchored.panelLeft).toBeLessThan(80);
});

test("new pipes get id-seeded theme-token hue colors and color-word pipeNames with collision suffixes", async ({ page }) => {
  await open(page);
  const existing = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return [...(doc.nodes.root as { children: string[] }).children];
  });
  await page.evaluate(() => window.__niriDemo.runAction("addPipe"));
  const first = await page.evaluate((known) => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const newId = root.children.find((id) => !known.includes(id))!;
    const pipe = doc.nodes[newId] as { label: string; color?: string };
    return { id: newId, label: pipe.label, color: pipe.color };
  }, existing);
  expect(first.label).toMatch(/^(Red|Orange|Yellow|Green|Cyan|Blue|Purple)$/);
  expect(first.color).toMatch(
    /^oklch\(var\(--_nl-group-l, 0\.57\) var\(--_nl-group-c, 0\.15\) [0-9.]+(?:\.[0-9]+)?\)$/,
  );
  const hue = Number(first.color!.match(/ ([0-9.]+)\)$/)![1]);
  const bands: Array<[string, (h: number) => boolean]> = [
    ["Red", (h) => h >= 345 || h < 30],
    ["Orange", (h) => h >= 30 && h < 60],
    ["Yellow", (h) => h >= 60 && h < 105],
    ["Green", (h) => h >= 105 && h < 165],
    ["Cyan", (h) => h >= 165 && h < 210],
    ["Blue", (h) => h >= 210 && h < 270],
    ["Purple", (h) => h >= 270 && h < 345],
  ];
  expect(bands.find(([, test]) => test(hue))?.[0]).toBe(first.label);
  // Rendered inline group color carries the generated theme-token expression.
  await expect(page.locator(`.nl-pipe[data-node-id="${first.id}"]`)).toHaveAttribute("style", /--nl-group-color/);

  // Occupy every base color word in root; the next new pipe gets `${base}1`.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    const commands = ["Red", "Orange", "Yellow", "Green", "Cyan", "Blue", "Purple"].map((label, index) => ({
      type: "insertPipe" as const,
      pipe: { kind: "pipe" as const, id: `occupied-${index}`, flowAxis: "y" as const, label, children: [] },
      parentId: "root",
    }));
    demo.history.applyBatch(commands, "occupy colors");
    demo.handle.layout.update(demo.history.doc);
  });
  const knownAfterOccupy = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return [...(doc.nodes.root as { children: string[] }).children];
  });
  await page.evaluate(() => window.__niriDemo.runAction("addPipe"));
  const suffixed = await page.evaluate((known) => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const newId = root.children.find((id) => !known.includes(id))!;
    const pipe = doc.nodes[newId] as { label: string; color?: string };
    return { label: pipe.label, color: pipe.color };
  }, knownAfterOccupy);
  expect(suffixed.label).toMatch(/^(Red|Orange|Yellow|Green|Cyan|Blue|Purple)1$/);
  expect(suffixed.color).toContain("oklch(var(--_nl-group-l");
});

test("resolved auto option labels update with media changes and settings localize inherited values", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  const settings = await openRootSettings(page);
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const prefs = settings.locator('[data-settings-preferences="host"]');
  await expect(prefs.locator('select[data-preference="theme"] option[value="auto"]')).toHaveText(
    "Auto (Day)",
  );
  await expect(prefs.locator('select[data-preference="density"] option[value="auto"]')).toHaveText(
    "Auto (Standard)",
  );
  await expect(
    prefs.locator('input[data-preference="shellEditor"][value="auto"]'),
  ).toHaveValue("auto");
  expect(
    await prefs
      .locator('.nl-pipe-settings-radio:has(input[data-preference="shellEditor"][value="auto"]) .nl-pipe-settings-radio-text')
      .textContent(),
  ).toBe("Auto (CodeMirror)");
  await expect(prefs.locator('select[data-preference="language"] option[value="auto"]')).toHaveText(
    "Auto (English)",
  );
  const localeSelectOption = page.locator('#locale-select option[value="auto"]');
  await expect(localeSelectOption).toHaveText("Auto (English)");

  // Media auto resolution updates the option label live.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(prefs.locator('select[data-preference="theme"] option[value="auto"]')).toHaveText(
    "Auto (Dark)",
  );
  await expect(page.locator('#actions button[data-action="theme"]')).toHaveText(
    "Theme: Auto (Dark)",
  );
  await page.emulateMedia({ colorScheme: "light" });
  await expect(prefs.locator('select[data-preference="theme"] option[value="auto"]')).toHaveText(
    "Auto (Day)",
  );

  // Localized inherited flow/strip values on a nested group.
  await page.locator("#locale-select").selectOption("zh_CN");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  const child = page.locator('.nl-pipe[data-node-id="pipe-source"]');
  await child.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label").click();
  const childSettings = page.locator('.nl-pipe.is-settings-open[data-node-id="pipe-source"]');
  await expect(childSettings).toBeVisible();
  const flowInherit = childSettings.locator(
    'input[type="radio"][data-settings-field="flow"][value=""]',
  );
  await expect(
    flowInherit.locator("xpath=ancestor::label").locator(".nl-pipe-settings-radio-text"),
  ).toHaveText("沿用上级：滚动");
  const stripInherit = childSettings.locator(
    'input[type="radio"][data-settings-field="stripPosition"][value=""]',
  );
  await expect(
    stripInherit.locator("xpath=ancestor::label").locator(".nl-pipe-settings-radio-text"),
  ).toHaveText("沿用上级：底部");
  // Auto settings labels follow the active locale too.
  await page.keyboard.press("Escape");
  const rootSettings = await openRootSettings(page);
  await rootSettings.locator('[data-settings-embed-tab="fields"]').click();
  await expect(
    rootSettings.locator('input[type="radio"][data-settings-field="resizeMode"][value="push"]').locator(
      "xpath=ancestor::label",
    ).locator(".nl-pipe-settings-radio-text"),
  ).toHaveText("单侧推挤");
  await expect(
    rootSettings.locator('input[type="radio"][data-settings-field="dragBackend"][value="auto"]').locator(
      "xpath=ancestor::label",
    ).locator(".nl-pipe-settings-radio-text"),
  ).toHaveText("自动（原生拖拽）");
});

test("root strip position syncs root datasets, pane headers and layers panel header for all edges", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Alt+Shift+L");
  const panel = page.locator("#layers");
  await expect(panel).toBeVisible();
  for (const pos of ["bottom", "top", "left", "right"] as const) {
    await page.evaluate((nextPos) => {
      const demo = window.__niriDemo;
      demo.history.apply({
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "stripPosition", value: nextPos }],
      });
      demo.handle.layout.update(demo.history.doc);
    }, pos);
    await expect(page.locator("#layout")).toHaveAttribute("data-root-strip-position", pos);
    await expect(page.locator("#stage")).toHaveAttribute("data-root-strip-position", pos);
    await expect(panel).toHaveAttribute("data-strip-position", pos);
    const metrics = await page.evaluate(() => {
      const pane = document.querySelector<HTMLElement>(
        ".nl-layer.is-active .nl-pane:not(.nl-settings-pane)",
      )!;
      const header = pane.querySelector<HTMLElement>(":scope > .nl-pane-header")!;
      const body = pane.querySelector<HTMLElement>(":scope > .nl-pane-body")!;
      const title = header.querySelector<HTMLElement>(".nl-pane-title")!;
      const actions = header.querySelector<HTMLElement>(".nl-pane-header-actions");
      const panelEl = document.querySelector<HTMLElement>("#layers")!;
      const head = panelEl.querySelector<HTMLElement>(":scope > .layer-panel-head")!;
      const main = panelEl.querySelector<HTMLElement>(":scope > .layer-panel-main")!;
      const layerTitle = head.querySelector<HTMLElement>(".layer-title")!;
      const cs = getComputedStyle;
      const px = (value: string) => Math.round(parseFloat(value));
      return {
        paneDir: cs(pane).flexDirection,
        headerOrder: cs(header).order,
        bodyOrder: cs(body).order,
        headerWidth: px(cs(header).width),
        headerHeight: px(cs(header).height),
        borderTop: cs(header).borderTopWidth,
        borderBottom: cs(header).borderBottomWidth,
        borderLeft: cs(header).borderLeftWidth,
        borderRight: cs(header).borderRightWidth,
        writingMode: cs(title).writingMode,
        actionsDir: actions ? cs(actions).flexDirection : "none",
        panelDir: cs(panelEl).flexDirection,
        headOrder: cs(head).order,
        mainOrder: cs(main).order,
        headDir: cs(head).flexDirection,
        headWidth: px(cs(head).width),
        headBorderTop: cs(head).borderTopWidth,
        headBorderBottom: cs(head).borderBottomWidth,
        headBorderLeft: cs(head).borderLeftWidth,
        headBorderRight: cs(head).borderRightWidth,
        panelTitleWriting: cs(layerTitle).writingMode,
        headHasTitle: head.contains(layerTitle),
        listInsideMain: main.contains(document.querySelector("#layer-list")),
        propsInsideMain: main.contains(document.querySelector(".layer-props")),
        footInsideMain: main.contains(document.querySelector(".layer-foot")),
        resizeDirect: Array.from(panelEl.children).every(
          (child) =>
            !child.classList.contains("layer-panel-resize") ||
            child.parentElement === panelEl,
        ),
      };
    });
    expect(metrics.headHasTitle).toBe(true);
    expect(metrics.listInsideMain).toBe(true);
    expect(metrics.propsInsideMain).toBe(true);
    expect(metrics.footInsideMain).toBe(true);
    expect(metrics.resizeDirect).toBe(true);
    if (pos === "bottom") {
      expect(metrics.paneDir).toBe("column");
      expect(metrics.headerOrder).toBe("2");
      expect(metrics.bodyOrder).toBe("1");
      expect(metrics.borderTop).toBe("1px");
      expect(metrics.borderBottom).toBe("0px");
      expect(metrics.panelDir).toBe("column");
      expect(metrics.headOrder).toBe("2");
      expect(metrics.mainOrder).toBe("1");
      expect(metrics.headDir).toBe("row");
      expect(metrics.headBorderTop).toBe("1px");
      expect(metrics.headBorderBottom).toBe("0px");
    } else if (pos === "top") {
      expect(metrics.paneDir).toBe("column");
      expect(metrics.headerOrder).toBe("1");
      expect(metrics.bodyOrder).toBe("2");
      expect(metrics.borderTop).toBe("0px");
      expect(metrics.borderBottom).toBe("1px");
      expect(metrics.panelDir).toBe("column");
      expect(metrics.headOrder).toBe("1");
      expect(metrics.mainOrder).toBe("2");
      expect(metrics.headDir).toBe("row");
      expect(metrics.headBorderTop).toBe("0px");
      expect(metrics.headBorderBottom).toBe("1px");
    } else if (pos === "left") {
      expect(metrics.paneDir).toBe("row");
      expect(metrics.headerOrder).toBe("1");
      expect(metrics.bodyOrder).toBe("2");
      expect(metrics.borderTop).toBe("0px");
      expect(metrics.borderBottom).toBe("0px");
      expect(metrics.borderLeft).toBe("0px");
      expect(metrics.borderRight).toBe("1px");
      expect(metrics.headerWidth).toBeGreaterThan(28);
      expect(metrics.headerWidth).toBeLessThan(48);
      expect(metrics.writingMode).toBe("vertical-rl");
      expect(metrics.actionsDir).toBe("column");
      expect(metrics.panelDir).toBe("row");
      expect(metrics.headOrder).toBe("1");
      expect(metrics.mainOrder).toBe("2");
      expect(metrics.headDir).toBe("column");
      expect(metrics.headWidth).toBeGreaterThan(28);
      expect(metrics.headWidth).toBeLessThan(48);
      expect(metrics.headBorderRight).toBe("1px");
      expect(metrics.headBorderLeft).toBe("0px");
      expect(metrics.panelTitleWriting).toBe("vertical-rl");
    } else {
      expect(metrics.paneDir).toBe("row");
      expect(metrics.headerOrder).toBe("2");
      expect(metrics.bodyOrder).toBe("1");
      expect(metrics.borderTop).toBe("0px");
      expect(metrics.borderBottom).toBe("0px");
      expect(metrics.borderLeft).toBe("1px");
      expect(metrics.borderRight).toBe("0px");
      expect(metrics.headerWidth).toBeGreaterThan(28);
      expect(metrics.headerWidth).toBeLessThan(48);
      expect(metrics.writingMode).toBe("vertical-rl");
      expect(metrics.actionsDir).toBe("column");
      expect(metrics.panelDir).toBe("row");
      expect(metrics.headOrder).toBe("2");
      expect(metrics.mainOrder).toBe("1");
      expect(metrics.headDir).toBe("column");
      expect(metrics.headWidth).toBeGreaterThan(28);
      expect(metrics.headWidth).toBeLessThan(48);
      expect(metrics.headBorderLeft).toBe("1px");
      expect(metrics.headBorderRight).toBe("0px");
      expect(metrics.panelTitleWriting).toBe("vertical-rl");
    }
  }

  // Document/print projection resets vertical pane rails to a horizontal top header.
  await page.locator('#actions button[data-action="printPreview"]').click();
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  const projection = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>(
      ".nl-layer.is-active .nl-pane:not(.nl-settings-pane)",
    )!;
    const header = pane.querySelector<HTMLElement>(":scope > .nl-pane-header")!;
    const body = pane.querySelector<HTMLElement>(":scope > .nl-pane-body")!;
    const title = header.querySelector<HTMLElement>(".nl-pane-title")!;
    const cs = getComputedStyle;
    return {
      paneDir: cs(pane).flexDirection,
      headerDir: cs(header).flexDirection,
      headerOrder: cs(header).order,
      bodyOrder: cs(body).order,
      writingMode: cs(title).writingMode,
      borderBottom: cs(header).borderBottomWidth,
      borderLeft: cs(header).borderLeftWidth,
      borderRight: cs(header).borderRightWidth,
    };
  });
  expect(projection).toEqual({
    paneDir: "column",
    headerDir: "row",
    headerOrder: "0",
    bodyOrder: "1",
    writingMode: "horizontal-tb",
    borderBottom: "1px",
    borderLeft: "0px",
    borderRight: "0px",
  });
});

