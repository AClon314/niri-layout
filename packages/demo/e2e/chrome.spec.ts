import { expect, test, type Page } from "@playwright/test";
import { replaceShellCode } from "./helpers.ts";
import { clearLayout } from "./helpers.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(250);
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

test("root settings is an embedded vertical tabs pipe (tabs / keys / import json) and hosts Layers inside the layout", async ({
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
  await expect(innerPipe).not.toHaveAttribute("data-node-id");
  // The inner vertical pipe defaults to 50% width and stays horizontally centered.
  const centered = await page.evaluate(() => {
    const stage = document.querySelector(".nl-pipe-settings-embed") as HTMLElement;
    const wrap = document.querySelector(".nl-settings-inner-wrap") as HTMLElement;
    const stageRect = stage.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    return {
      ratio: wrapRect.width / stageRect.width,
      leftGap: wrapRect.left - stageRect.left,
      rightGap: stageRect.right - wrapRect.right,
    };
  });
  expect(Math.abs(centered.ratio - 0.5)).toBeLessThan(0.03);
  expect(Math.abs(centered.leftGap - centered.rightGap)).toBeLessThan(3);
  await expect(settings.locator("[data-settings-embed-tab]")).toHaveText([
    "tabs",
    "keys",
    "import json",
  ]);
  // The three settings tabs are protected runtime panes (fit-content height)
  // stacked/scrollable in a normal vertical pipe: all visible at once.
  const settingsPanes = settings.locator(".nl-settings-pane");
  await expect(settingsPanes).toHaveCount(3);
  for (const id of ["tabs", "keys", "import"]) {
    await expect(settings.locator(`.nl-settings-pane[data-settings-panel="${id}"]`)).toBeVisible();
  }
  await expect(settings.locator(".nl-settings-splitter")).toHaveCount(3);
  await expect(settings.locator(".nl-settings-pane.is-tab-hidden")).toHaveCount(0);
  const hiddenPaneCount = await settingsPanes.evaluateAll((panes) =>
    panes.map((pane) => ({
      protected: pane.getAttribute("data-protected"),
      nodeId: pane.getAttribute("data-node-id"),
    })),
  );
  expect(hiddenPaneCount).toEqual([
    { protected: "true", nodeId: null },
    { protected: "true", nodeId: null },
    { protected: "true", nodeId: null },
  ]);
  await expect(settings.locator('[data-settings-action="close-all"]')).toHaveCount(1);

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
        type: "dissolve-pipe",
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
      headerText: pane.querySelector(".nl-pane-header .nl-pane-title")?.textContent,
    };
  });
  // Import pane is fit-content (smaller than the max body viewport), protected,
  // titled like a pane, and the primary button has readable contrast.
  expect(importFit.paneHeight).toBeLessThan(importFit.bodyHeight + 1);
  expect(importFit.paneVisible).toBe(true);
  expect(importFit.headerText).toBe("import json");
  expect(importFit.applyColor).toBe("rgb(255, 255, 255)");
  expect(importFit.applyBg).toBe("rgb(17, 17, 17)");
  await page.locator("#import-cancel").click();
  await expect(settings).toHaveCount(0);

  const reopened = await openRootSettings(page);
  await expect(reopened.locator('[data-settings-embed-tab="tabs"]')).toHaveClass(/is-active/);
  await expect(reopened.locator('[data-host-settings-action="layers"]')).toHaveText("Layers");
  await reopened.locator('[data-host-settings-action="layers"]').click();
  const layers = page.locator("#layers");
  await expect(layers).toBeVisible();
  expect(await page.evaluate(() => {
    const panel = document.querySelector("#layers") as HTMLElement;
    const root = document.querySelector(".nl-root") as HTMLElement;
    const layer = document.querySelector(".nl-layer") as HTMLElement;
    return {
      insideRoot: panel.parentElement === root,
      panelZ: Number(getComputedStyle(panel).zIndex),
      layerZ: Number(getComputedStyle(layer).zIndex),
    };
  })).toMatchObject({ insideRoot: true, panelZ: expect.any(Number) });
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

test("pipe names and pane titles preserve their case and JS shell close_all clears the root", async ({ page }) => {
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

  await page.keyboard.press("Alt+Shift+E");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell).toBeVisible();
  await replaceShellCode(page, shell, "niri.close_all();");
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
  const splitterBox = (await settings.locator('.nl-settings-splitter[data-settings-splitter="tabs"]').boundingBox())!;
  await page.mouse.move(splitterBox.x + 60, splitterBox.y + splitterBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(splitterBox.x + 60, splitterBox.y + splitterBox.height / 2 + 42, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  const tabsHeight1 = (await tabsPane.boundingBox())!.height;
  expect(tabsHeight1).toBeGreaterThan(tabsHeight0 + 25);
  await expect(tabsPane).toHaveAttribute("data-settings-resized", "true");
  // Double-click the splitter resets that pane to fit-content.
  await settings.locator('.nl-settings-splitter[data-settings-splitter="tabs"]').dblclick();
  await page.waitForTimeout(100);
  expect(Math.abs((await tabsPane.boundingBox())!.height - tabsHeight0)).toBeLessThan(2);

  // Drag the keys chip above the tabs pane: reorders runtime panes + chips.
  const keysChip = settings.locator('[data-settings-embed-tab="keys"]');
  const chipBox = (await keysChip.boundingBox())!;
  const bodyBox = (await settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body").boundingBox())!;
  await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(chipBox.x + 40, bodyBox.y + 160, { steps: 10 });
  // Same drag ghost/threshold feedback as document title/chip drags.
  await expect(page.locator(".nl-drag-ghost")).toHaveText("keys");
  await expect(settings.locator('[data-settings-drop="before"]')).toHaveCount(1);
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
  expect(order.panes).toEqual(["keys", "tabs", "import"]);
  expect(order.chips).toEqual(["keys", "tabs", "import"]);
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
  expect(afterOutside.panes).toEqual(["keys", "tabs", "import"]);
  expect(afterOutside.pipes).toBe(9);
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
  expect(afterHeaderOutside.panes).toEqual(["keys", "tabs", "import"]);
  expect(afterHeaderOutside.ghosts).toBe(0);
  expect(afterHeaderOutside.doc).toBe(beforeDoc);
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
        ratio: wrapRect.width / stageRect.width,
        leftGap: wrapRect.left - stageRect.left,
        rightGap: stageRect.right - wrapRect.right,
      };
    });
  const initial = await geometry();
  expect(Math.abs(initial.ratio - 0.5)).toBeLessThan(0.03);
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
  expect(wider.ratio).toBeGreaterThan(initial.ratio + 0.08);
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
  expect(narrower.ratio).toBeLessThan(wider.ratio - 0.04);
  expect(narrower.ratio).toBeGreaterThanOrEqual(0.2);
  expect(Math.abs(narrower.leftGap - narrower.rightGap)).toBeLessThan(3);

  await rightHandle.dblclick();
  await page.waitForTimeout(60);
  const reset = await geometry();
  expect(Math.abs(reset.ratio - 0.5)).toBeLessThan(0.03);
  expect(Math.abs(reset.leftGap - reset.rightGap)).toBeLessThan(3);
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDoc);
});
